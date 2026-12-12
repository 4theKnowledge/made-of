/**
 * A Combine run played on the device (T-0645; supersedes D14 for the app).
 *
 * The run's whole engine state and its theme bundle come from
 * `GET /runs/[id]/local`. Every move is applied here, at once, with the
 * server's own reducer (packages/core), and answered in the same shape
 * `/move` used to answer, so the controller and its animations don't
 * change. Moves then go to `POST /runs/[id]/moves` in batches, in the
 * background: the server replays them from its stored state and stays the
 * record of the run (scores, discoveries, leaderboards). If its state
 * differs from ours after a batch, its state wins and `onReset` hands it
 * to the controller.
 *
 * One batch in flight at a time. A batch is sent once the player has been
 * idle for FLUSH_IDLE_MS, at once when BATCH_EAGER moves are waiting, and
 * whenever the controller needs the server to be current (`drain`: before
 * finish, a detail card, the book, going to the background).
 */

import { deviceStore } from '@/lib/device-store';

import {
  affordances,
  catalog,
  diffViews,
  ENGINE_VERSION,
  findHint,
  hydrateBundle,
  itemIds,
  reduce,
  runStateHash,
  thinClientView,
  upgradeState,
  type EngineAction,
  type GameState,
  type SerialisedBundle,
  type ThemeBundle,
} from './core';
import {
  clog,
  combineRunApi,
  CombineApiError,
  type Action,
  type Affordances,
  type CatalogItem,
  type CombineView,
  type MoveResponse,
} from './api';

const FLUSH_IDLE_MS = 500;
const BATCH_EAGER = 12;
const BATCH_MAX = 64;
const BUNDLE_STORE = 'combine:bundle';

/** The last bundle, kept across launches: a theme is ~300 KB of JSON. */
let held: { key: string; bundle: ThemeBundle } | null = null;

function heldBundle(): { key: string; bundle: ThemeBundle } | null {
  if (held) return held;
  try {
    const raw = deviceStore.get(BUNDLE_STORE);
    if (!raw) return null;
    const { key, bundle } = JSON.parse(raw) as { key: string; bundle: SerialisedBundle };
    held = { key, bundle: hydrateBundle(bundle) };
    return held;
  } catch {
    return null;
  }
}

function holdBundle(key: string, s: SerialisedBundle) {
  held = { key, bundle: hydrateBundle(s) };
  try {
    deviceStore.set(BUNDLE_STORE, JSON.stringify({ key, bundle: s }));
  } catch {
    // Persistence is a nicety: the next launch downloads it again.
  }
  return held.bundle;
}

/** The device-played run per run id, so a board that reopens waits for
 *  the moves the last one hadn't sent before reading the run again. */
const live = new Map<string, LocalRun>();

export interface LocalView {
  seq: number;
  state: CombineView;
  affordances: Affordances;
  items: Record<string, CatalogItem>;
  startedAt: string | null;
}

export class LocalRun {
  readonly runId: string;
  private state: GameState;
  private bundle: ThemeBundle;
  private readonly scopeKnown: string[];
  /** Ids the player has found in this run's scope, for "first-ever". */
  private readonly known: Set<string>;
  private view: ReturnType<typeof thinClientView>;
  private readonly startedAt: string | null;
  /** The server's seq: every move before it is stored there. */
  acked: number;
  /** Moves the server hasn't had yet, each with the state it led to. */
  private pending: { action: Action; state: GameState }[] = [];
  private sending: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  /** The server's state replaced ours (it diverged, or a seq mismatch). */
  onReset: ((v: LocalView) => void) | null = null;
  /** The server can't take this run any more (it ended, or the engine moved). */
  onConflict: ((e: CombineApiError) => void) | null = null;

  private constructor(runId: string, seq: number, state: GameState, bundle: ThemeBundle, scopeKnown: string[], startedAt: string | null) {
    this.runId = runId;
    this.acked = seq;
    this.state = state;
    this.bundle = bundle;
    this.scopeKnown = scopeKnown;
    this.known = new Set([...(state.lifetimeKnown ?? []), ...scopeKnown, ...state.found]);
    this.view = thinClientView(state, scopeKnown);
    this.startedAt = startedAt;
  }

  /** The run from the server, or null when it can't be played here (an
   *  engine that differs from this build's: the controller plays thin). */
  static async load(runId: string): Promise<LocalRun | null> {
    const before = live.get(runId);
    if (before) {
      await before.drain();
      before.close();
      live.delete(runId);
    }
    const have = heldBundle();
    let r = await combineRunApi.local(runId, have?.key ?? null);
    if (r.engineVersion !== ENGINE_VERSION) {
      clog('local: server engine', r.engineVersion, 'app engine', ENGINE_VERSION, '→ thin');
      return null;
    }
    let bundle: ThemeBundle | null = null;
    if (r.bundle) bundle = holdBundle(r.bundleKey, r.bundle as SerialisedBundle);
    else if (have?.key === r.bundleKey) bundle = have.bundle;
    if (!bundle) {
      r = await combineRunApi.local(runId, null);
      if (!r.bundle) return null;
      bundle = holdBundle(r.bundleKey, r.bundle as SerialisedBundle);
    }
    clog('local: run', runId, 'seq', r.seq, r.bundle ? 'bundle downloaded' : 'bundle held');
    const lr = new LocalRun(runId, r.seq, upgradeState(r.state as GameState), bundle, r.scopeKnown, r.startedAt);
    live.set(runId, lr);
    return lr;
  }

  /** The whole view, as GET /move answered it. */
  current(): LocalView {
    const afford = affordances(this.bundle, this.state, this.scopeKnown);
    return {
      seq: this.acked,
      state: this.view as unknown as CombineView,
      affordances: afford as unknown as Affordances,
      items: catalog(this.bundle, itemIds(this.bundle, [this.view, afford])) as Record<string, CatalogItem>,
      startedAt: this.startedAt,
    };
  }

  get over(): boolean {
    return this.state.over;
  }

  /** One move, now: the answer `/move` would have given. */
  apply(action: Action): MoveResponse {
    const prev = this.state;
    const prevView = this.view;
    const t0 = Date.now();
    const hint =
      action.type === 'hint'
        ? findHint(this.bundle, {
            board: prev.board,
            size: prev.n,
            tray: prev.tray,
            hold: prev.hold,
            chapter: prev.chapter,
            found: new Set([...prev.found, ...(prev.lifetimeKnown ?? [])]),
          })
        : null;
    const result = reduce(prev, this.bundle, action as EngineAction);
    const events = result.events;
    const noop = result.state === prev || (events.length > 0 && events.every((e) => e.type === 'nope'));
    if (noop) {
      return {
        seq: this.acked,
        noop: true,
        events: events as unknown as MoveResponse['events'],
        diff: { set: {}, unset: [] },
        affordances: affordances(this.bundle, prev, this.scopeKnown) as unknown as Affordances,
        items: {},
      };
    }
    this.state = result.state;
    this.view = thinClientView(result.state, this.scopeKnown);
    this.pending.push({ action, state: result.state });
    const afford = affordances(this.bundle, result.state, this.scopeKnown);
    const sentHint = hint ?? null;
    const items = catalog(
      this.bundle,
      itemIds(this.bundle, [this.view, events, afford, sentHint]),
      itemIds(this.bundle, [prevView]),
    ) as Record<string, CatalogItem>;
    const found = events.flatMap((e) => (e.type === 'discovery' ? [e.out] : []));
    const discoveries: NonNullable<MoveResponse['discoveries']> = {};
    for (const out of found) {
      discoveries[out] = { firstLifetime: !this.known.has(out), fact: this.bundle.items.get(out)?.fact || null };
      this.known.add(out);
    }
    clog('local move', action.type, `${Date.now() - t0}ms`, 'pending', this.pending.length);
    this.schedule();
    return {
      seq: this.acked + this.pending.length,
      noop: false,
      events: events as unknown as MoveResponse['events'],
      diff: diffViews(prevView, this.view),
      affordances: afford as unknown as Affordances,
      items,
      ...(sentHint ? { hint: sentHint as unknown as MoveResponse['hint'] } : {}),
      ...(found.length ? { discoveries } : {}),
    };
  }

  private schedule() {
    if (this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.pending.length >= BATCH_EAGER || this.state.over) {
      void this.flush();
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, FLUSH_IDLE_MS);
  }

  /** Send what's waiting (one batch at a time). Never throws. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.sending) return this.sending;
    if (this.closed || this.pending.length === 0) return Promise.resolve();
    const p = this.sendBatch().finally(() => {
      this.sending = null;
    });
    this.sending = p;
    return p;
  }

  /** Every move stored on the server, or false if that couldn't happen
   *  (offline; the moves stay waiting and go with the next flush). */
  async drain(): Promise<boolean> {
    for (let i = 0; i < 8 && !this.closed; i++) {
      await this.flush();
      if (this.pending.length === 0) return true;
      if (this.failures > 0) return false;
    }
    return this.pending.length === 0;
  }

  /** No more sending (a new run took over, or the screen went away after
   *  its last drain). */
  close() {
    this.closed = true;
    if (live.get(this.runId) === this) live.delete(this.runId);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private failures = 0;
  /** A batch that may have landed before its answer was lost: resent as
   *  it was, so the server can answer it from its record of it. */
  private retryLen: number | null = null;

  private async sendBatch(): Promise<void> {
    const batch = this.pending.slice(0, this.retryLen ?? BATCH_MAX);
    const from = this.acked;
    const hash = runStateHash(batch[batch.length - 1].state);
    try {
      const r = await combineRunApi.moves(this.runId, from, batch.map((b) => b.action), hash);
      this.failures = 0;
      this.retryLen = null;
      if (this.closed) return;
      clog('local sync', batch.length, 'moves → seq', r.seq, r.diverged ? 'DIVERGED' : 'ok', r.replayed ? '(replayed)' : '');
      if (r.diverged && r.state) {
        this.adopt(r.seq, upgradeState(r.state as GameState));
        return;
      }
      this.acked = r.seq;
      this.pending = this.pending.slice(batch.length);
      if (this.pending.length) this.schedule();
    } catch (e) {
      if (this.closed) return;
      if (e instanceof CombineApiError && e.status === 409) {
        const body = e.body ?? {};
        if (body.error === 'seq mismatch') {
          // The server holds another state than we think: take it.
          await this.reload();
          return;
        }
        this.close();
        this.onConflict?.(e);
        return;
      }
      // Offline or a server error: keep the moves and try again later.
      this.failures += 1;
      this.retryLen = batch.length;
      const wait = Math.min(15000, 1000 * 2 ** Math.min(this.failures, 4));
      clog('local sync failed', e instanceof CombineApiError ? e.status : String(e), 'retry in', wait);
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush();
      }, wait);
    }
  }

  /** Re-read the run from the server and start over from its state. */
  async reload(): Promise<void> {
    const r = await combineRunApi.local(this.runId, heldBundle()?.key ?? null).catch((e: unknown) => {
      if (e instanceof CombineApiError && e.status === 409) {
        this.close();
        this.onConflict?.(e);
      }
      return null;
    });
    if (!r || this.closed) return;
    // The snapshot moved on since we loaded: play on the server's bundle.
    if (r.bundle) this.bundle = holdBundle(r.bundleKey, r.bundle as SerialisedBundle);
    this.adopt(r.seq, upgradeState(r.state as GameState));
  }

  private adopt(seq: number, state: GameState) {
    clog('local reset to the server at seq', seq);
    this.acked = seq;
    this.pending = [];
    this.retryLen = null;
    this.state = state;
    this.view = thinClientView(state, this.scopeKnown);
    for (const id of state.found) this.known.add(id);
    this.onReset?.(this.current());
  }
}
