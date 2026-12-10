import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Share } from 'react-native';

import { deviceStore } from '@/lib/device-store';
import { haptic } from '@/lib/haptics';
import { clearNowPlaying, setNowPlaying } from '@/lib/now-playing';

import {
  CombineApiError,
  combineRunApi,
  type Action,
  type Affordances,
  type CatalogItem,
  type CombineView,
  type HintResult,
  type MoveResponse,
  type RunEvent,
  type RunMode,
  type TileSource,
} from './api';
import { applyDiff, dailyShare, dailySummary, endlessShareText, type DailyShareSummary } from './core';
import { bestKey, cap, dailyKeyFor, missionLabel } from './format';

/**
 * The thin controller for a server-run Combine game (D14, T-0547). It holds
 * view state only: the last view the server confirmed, what's on screen
 * (that view plus at most one optimistic placement), selection and helper
 * modes, and the effects queue. Every rule decision comes back from
 * `POST /api/combine/runs/[id]/move`.
 *
 * One move at a time. A move takes one round trip (~220-290 ms on a phone,
 * T-0529), about as long as the merge animation that covers it. While one
 * is in flight, the player can still pick up a tile and drop it: that one
 * drop is queued and sent when the answer lands, if its tile is still in
 * the same slot and its cell is still free (for a place). Anything else
 * during the flight is ignored. Queuing more than one, or other actions,
 * would mean guessing the next tray and board, which only the server knows.
 */

export type HelperMode = 'clear' | 'move' | 'shore' | 'pluck' | 'pull';
export type Selected = { source: TileSource; slot: number } | null;
export type CellFx = 'placed' | 'pop' | 'discover' | 'nope' | 'crumble' | 'fuse';

export interface Fx {
  key: number;
  cells: Record<number, CellFx>;
  /** Tiles the server already removed that stay drawn while they animate out. */
  ghosts: Record<number, string>;
  /** "+12" floating up from a cell. */
  floats: Record<number, string>;
}

export interface Result {
  final: CombineView;
  best: number;
  newBest: boolean;
  durationMs: number | null;
  /** Daily only: position on today's leaderboard, when signed in with a handle. */
  rank: { position: number; total: number } | 'unranked' | 'loading' | 'error' | null;
}

type Phase = 'loading' | 'error' | 'played' | 'ready';

interface Optimistic {
  source: TileSource;
  slot: number;
  cell: number;
  tile: string;
  /** Onto an empty cell: draw the tile there straight away. */
  place: boolean;
}

const EMPTY_FX: Fx = { key: 0, cells: {}, ghosts: {}, floats: {} };
const STEP_MS = 260;

export function useCombineRun({ mode, theme, reduceMotion }: { mode: RunMode; theme: string; reduceMotion: boolean }) {
  const [day] = useState(dailyKeyFor);
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<CombineView | null>(null);
  const [items, setItems] = useState<ReadonlyMap<string, CatalogItem>>(new Map());
  const [aff, setAff] = useState<Affordances>({ targets: {}, promote: [] });
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [pendingCell, setPendingCell] = useState<number | null>(null);
  const [selected, setSelected] = useState<Selected>(null);
  const [helperMode, setHelperMode] = useState<HelperMode | null>(null);
  const [moveFrom, setMoveFrom] = useState<number | null>(null);
  const [fx, setFx] = useState<Fx>(EMPTY_FX);
  const [notice, setNotice] = useState<string | null>(null);
  const [hint, setHint] = useState<HintResult | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [played, setPlayed] = useState<DailyShareSummary | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [handle, setHandle] = useState<string | null>(null);
  const [themeName, setThemeName] = useState(cap(theme));

  const runId = useRef<string | null>(null);
  const seq = useRef(0);
  const confirmed = useRef<CombineView | null>(null);
  const shown = useRef<CombineView | null>(null);
  const itemsRef = useRef<Map<string, CatalogItem>>(new Map());
  const inFlight = useRef(false);
  const queued = useRef<{ action: Action; opt: Optimistic } | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const fxKey = useRef(0);
  const alive = useRef(true);
  /** This run's natural end has been sent to /finish (or is being). */
  const banked = useRef(false);

  useEffect(() => {
    alive.current = true;
    const pending = timers.current;
    return () => {
      alive.current = false;
      pending.forEach(clearTimeout);
    };
  }, []);

  const later = (ms: number, fn: () => void) => {
    if (ms <= 0) return fn();
    timers.current.push(setTimeout(() => alive.current && fn(), ms));
  };

  const show = (v: CombineView) => {
    shown.current = v;
    setView(v);
  };

  const mergeItems = (add: Record<string, CatalogItem>) => {
    const keys = Object.keys(add);
    if (keys.length === 0) return;
    const next = new Map(itemsRef.current);
    for (const k of keys) next.set(k, add[k]);
    itemsRef.current = next;
    setItems(next);
  };

  const say = (text: string, ms = 2600) => {
    setNotice(text);
    AccessibilityInfo.announceForAccessibility(text);
    const at = text;
    later(ms, () => setNotice((n) => (n === at ? null : n)));
  };

  const name = (id: string | null | undefined) => (id ? cap(itemsRef.current.get(id)?.name ?? 'something') : 'something');

  /* ---------- loading ---------- */

  const adopt = (r: { seq: number; state: CombineView; affordances: Affordances; items: Record<string, CatalogItem>; startedAt: string | null }) => {
    seq.current = r.seq;
    confirmed.current = r.state;
    mergeItems(r.items);
    setAff(r.affordances);
    setStartedAt(r.startedAt);
    show(r.state);
  };

  const load = async (restart = false) => {
    setPhase('loading');
    setError(null);
    setResult(null);
    setHint(null);
    setSelected(null);
    setHelperMode(null);
    setMoveFrom(null);
    queued.current = null;
    inFlight.current = false;
    setPendingCell(null);
    try {
      void combineRunApi.handle().then((h) => alive.current && setHandle(h));
      void combineRunApi.themes().then(
        (ts) => {
          const t = ts.find((x) => x.code === theme);
          if (t && alive.current) setThemeName(t.label);
        },
        () => {},
      );
      if (mode === 'daily' && !restart) {
        const local = readDailyRecord(day);
        const server = local ? null : await combineRunApi.dailyStatus(day).catch(() => null);
        if (local || server === true) {
          setPlayed(local);
          setPhase('played');
          return;
        }
      }
      const started = await combineRunApi.start(mode, theme, mode === 'daily' ? day : null, restart);
      runId.current = started.runId;
      const v = await combineRunApi.view(started.runId);
      if (!alive.current) return;
      banked.current = false;
      adopt(v);
      setPhase('ready');
    } catch (e) {
      if (!alive.current) return;
      setError(loadError(e));
      setPhase('error');
    }
  };

  const resync = async () => {
    if (!runId.current) return;
    try {
      adopt(await combineRunApi.view(runId.current));
    } catch (e) {
      if (e instanceof CombineApiError && e.status === 409) return void load();
      say('Couldn’t reach the server. Pull the board up again in a moment.');
    }
  };

  useEffect(() => {
    // A new mode or theme is a new screen key; this runs once per screen.
    queueMicrotask(() => void load());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- moves ---------- */

  const moveWithRetry = async (action: Action): Promise<MoveResponse> => {
    const next = seq.current + 1;
    for (let attempt = 0; ; attempt++) {
      try {
        return await combineRunApi.move(runId.current!, next, action);
      } catch (e) {
        // Dropped connection: send the same seq again. If the first one did
        // land, the server answers with that move's stored result.
        if (e instanceof CombineApiError && e.status === 0 && attempt < 2) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          continue;
        }
        throw e;
      }
    }
  };

  const submit = (action: Action, opt?: Optimistic) => {
    if (!runId.current || phase !== 'ready') return;
    if (inFlight.current) {
      if (opt && !queued.current) {
        queued.current = { action, opt };
        if (shown.current) show(optimistic(shown.current, opt));
      }
      return;
    }
    void send(action, opt);
  };

  const send = async (action: Action, opt?: Optimistic) => {
    inFlight.current = true;
    setPendingCell(opt ? opt.cell : null);
    if (opt && confirmed.current) show(optimistic(confirmed.current, opt));
    try {
      const r = await moveWithRetry(action);
      if (!alive.current) return;
      const prev = confirmed.current!;
      if (r.noop) {
        show(prev);
        const nope = r.events.find((e) => e.type === 'nope');
        if (nope && nope.type === 'nope') {
          haptic('mistake');
          frame({ [nope.at]: 'nope' }, {}, {});
          say('Nothing comes of that.');
        }
      } else {
        const next = applyDiff(prev, r.diff) as CombineView;
        confirmed.current = next;
        seq.current = r.seq;
        mergeItems(r.items);
        setAff(r.affordances);
        show(next);
        play(prev, next, r.events, opt);
        if (r.hint) setHint(r.hint);
        if (next.over) queued.current = null;
      }
    } catch (e) {
      if (!alive.current) return;
      if (confirmed.current) show(confirmed.current);
      queued.current = null;
      haptic('mistake');
      if (e instanceof CombineApiError && e.status === 409) {
        // Another device or tab moved this run, or it ended: take the server's view.
        await resync();
      } else if (e instanceof CombineApiError && e.status === 429) {
        say('Too many moves at once. Give it a second.');
      } else {
        say('Couldn’t reach the server, so that move didn’t happen. Try again.');
      }
    } finally {
      inFlight.current = false;
      setPendingCell(null);
    }
    flushQueue();
  };

  const flushQueue = () => {
    const q = queued.current;
    queued.current = null;
    if (!q) return;
    const v = confirmed.current;
    const ok =
      v &&
      !v.over &&
      !v.choosing &&
      (q.opt.source === 'hold' ? v.hold : v.tray)[q.opt.slot] === q.opt.tile &&
      (q.opt.place ? v.board[q.opt.cell] == null : v.board[q.opt.cell] != null);
    if (ok) void send(q.action, q.opt);
    else if (v) show(v);
  };

  /** One effects frame. Cells animate when `key` changes. */
  const frame = (cells: Fx['cells'], ghosts: Fx['ghosts'], floats: Fx['floats']) => {
    fxKey.current += 1;
    setFx({ key: fxKey.current, cells, ghosts, floats });
  };

  /** Turn the server's events into effects, haptics and one announcement. */
  const play = (prev: CombineView, next: CombineView, events: RunEvent[], opt?: Optimistic) => {
    const step = reduceMotion ? 0 : STEP_MS;
    const said: string[] = [];
    let t = 0;
    let chain = 0;
    const lastAt = new Map<string, number>();
    const placed = events.find((e) => e.type === 'placed');
    if (placed && placed.type === 'placed' && !events.some((e) => e.type === 'combine')) {
      frame({ [placed.at]: 'placed' }, {}, {});
      if (!opt) haptic('drop');
    }
    for (const e of events) {
      switch (e.type) {
        case 'combine': {
          const cells: Fx['cells'] = {};
          const ghosts: Fx['ghosts'] = {};
          e.cells.forEach((c, i) => {
            if (c === e.at) return;
            cells[c] = 'fuse';
            if (e.inputs[i]) ghosts[c] = e.inputs[i];
          });
          cells[e.at] = 'pop';
          const floats = { [e.at]: `+${e.pts}${e.mult > 1 ? ` ×${e.mult}` : ''}` };
          const n = chain;
          later(t, () => {
            frame(cells, ghosts, floats);
            haptic(n === 0 && e.mult <= 1 ? 'made' : 'chain', n + 1);
          });
          lastAt.set(e.out, e.at);
          said.push(`Made ${name(e.out)}, +${e.pts}${e.mult > 1 ? `, chain ×${e.mult}` : ''}`);
          chain += 1;
          t += step;
          break;
        }
        case 'discovery': {
          const at = lastAt.get(e.out);
          later(Math.max(0, t - step / 2), () => {
            if (at != null) frame({ [at]: 'discover' }, {}, {});
            haptic('discovery');
          });
          said.push(`New discovery: ${name(e.out)}`);
          break;
        }
        case 'shipped':
          said.push(`${name(e.out)} shipped, +${e.bonus}`);
          break;
        case 'crumble': {
          const ghosts: Fx['ghosts'] = {};
          const cells: Fx['cells'] = {};
          for (const c of e.cells) {
            const id = prev.board[c];
            if (id) ghosts[c] = id;
            cells[c] = 'crumble';
          }
          later(t, () => {
            frame(cells, ghosts, {});
            haptic('crumble');
          });
          said.push(e.cells.length === 1 ? 'A tile crumbled' : `${e.cells.length} tiles crumbled`);
          break;
        }
        case 'hold-crumble':
          later(t, () => haptic('crumble'));
          said.push('A held tile crumbled');
          break;
        case 'mission-done':
          later(t, () => haptic('mission'));
          said.push(`Mission done: ${missionLabel(e.mission, itemsRef.current)}`);
          break;
        case 'mission-failed':
          later(t, () => haptic('lifeLost'));
          said.push(`Mission missed: a life lost, ${e.lives} left`);
          break;
        case 'chapter-up':
          later(t + step, () => haptic('levelUp'));
          said.push(next.missions ? `Level ${e.chapter + 1}` : `Chapter ${e.chapter + 1}`);
          break;
        case 'core-complete':
          later(t, () => haptic('mission'));
          said.push(`Core list found in ${e.turns} turns. Keep going for the bonus, or finish.`);
          break;
        case 'bonus-found':
          said.push(`Bonus found: ${name(e.out)}`);
          break;
        case 'over':
          said.push('Game over');
          break;
      }
    }
    later(t + 700, () => setFx((f) => (f.key === fxKey.current ? EMPTY_FX : f)));
    if (said.length) say(said.join('. ') + '.');
    else if (placed && placed.type === 'placed') AccessibilityInfo.announceForAccessibility(`Placed ${name(placed.tile)}`);
  };

  /* ---------- player intents ---------- */

  const busy = () => {
    const v = shown.current;
    return !v || v.over || !!v.choosing || phase !== 'ready' || (v.mode === 'daily' && !startedAt);
  };

  /** Drop a tray or hold tile on a cell (drag or tap). */
  const dropTile = (source: TileSource, slot: number, cell: number) => {
    const v = shown.current;
    if (!v || busy()) return;
    const tile = (source === 'hold' ? v.hold : v.tray)[slot];
    if (!tile) return;
    const place = v.board[cell] == null;
    haptic('drop');
    setSelected(null);
    submit(
      place ? { type: 'place', slot, cell, source } : { type: 'drop-on', slot, cell, source },
      { source, slot, cell, tile, place },
    );
  };

  const toHold = (slot: number) => {
    const v = shown.current;
    if (!v || busy() || inFlight.current) return;
    if (!v.tray[slot] || !v.hold.some((h) => h == null)) return;
    haptic('drop');
    setSelected(null);
    submit({ type: 'hold', slot });
  };

  const tapSlot = (source: TileSource, slot: number) => {
    if (busy()) return;
    setHelperMode(null);
    setSelected((s) => {
      if (s && s.source === source && s.slot === slot) return null;
      haptic('pickup');
      return { source, slot };
    });
  };

  const tapCell = (cell: number) => {
    const v = shown.current;
    if (!v || busy()) return;
    const id = v.board[cell];
    if (helperMode === 'clear') {
      if (id == null) return;
      setHelperMode(null);
      return submitIdle({ type: 'clear', cell });
    }
    if (helperMode === 'shore') {
      const c = v.crumb[cell];
      if (!id || !c || c.id !== id) return;
      setHelperMode(null);
      return submitIdle({ type: 'shore', cell });
    }
    if (helperMode === 'pluck') {
      if (id == null || !v.hold.some((h) => h == null)) return;
      setHelperMode(null);
      return submitIdle({ type: 'pluck-hold', cell });
    }
    if (helperMode === 'move') {
      if (moveFrom == null) {
        if (id == null) return setHelperMode(null);
        haptic('pickup');
        return setMoveFrom(cell);
      }
      if (moveFrom === cell) return setMoveFrom(null);
      const from = moveFrom;
      setHelperMode(null);
      setMoveFrom(null);
      haptic('drop');
      return submitIdle({ type: 'move', from, to: cell });
    }
    if (selected) return dropTile(selected.source, selected.slot, cell);
    if (id != null && aff.promote.includes(cell)) submitIdle({ type: 'promote', cell });
  };

  /** Non-placement actions wait for the board to settle rather than queue. */
  const submitIdle = (action: Action) => {
    if (inFlight.current) return;
    submit(action);
  };

  const helper = (which: 'hint' | 'swap' | 'undo' | 'wipe' | HelperMode) => {
    const v = shown.current;
    if (!v || busy()) return;
    setSelected(null);
    setMoveFrom(null);
    if (which === 'hint') return submitIdle({ type: 'hint' });
    if (which === 'swap') return submitIdle({ type: 'swap' });
    if (which === 'undo') return submitIdle({ type: 'undo' });
    if (which === 'wipe') return submitIdle({ type: 'wipe-board' });
    setHelperMode((m) => (m === which ? null : which));
  };

  const pull = (item: string) => {
    if (helperMode !== 'pull') return;
    setHelperMode(null);
    submitIdle({ type: 'pull', item });
  };

  const choose = (i: number) => submitIdle({ type: 'choose', outputIndex: i });
  const cancelChoice = () => submitIdle({ type: 'cancel-choice' });

  const startDaily = async () => {
    if (!runId.current) return;
    try {
      const r = await combineRunApi.startDaily(runId.current);
      setStartedAt(r.startedAt ?? new Date().toISOString());
    } catch {
      say('Couldn’t start the clock. Try again.');
    }
  };

  /* ---------- the end ---------- */

  const catalog = () => ({ theme: { name: themeName }, items: itemsRef.current });


  const finishRun = async (early: boolean) => {
    if (!runId.current || finishing) return;
    if (early && inFlight.current) return;
    banked.current = true;
    setFinishing(true);
    try {
      let r;
      try {
        r = await combineRunApi.finish(runId.current, seq.current, early ? [{ type: 'finish' }] : []);
      } catch (e) {
        // Our seq was behind: take the server's view and bank from there.
        if (!(e instanceof CombineApiError && e.status === 409)) throw e;
        await resync();
        r = await combineRunApi.finish(runId.current, seq.current, early ? [{ type: 'finish' }] : []);
      }
      if (!alive.current) return;
      const final = r.state;
      const key = bestKey(final.theme, final.mode);
      const before = Number(deviceStore.get(key) ?? 0) || 0;
      const newBest = final.mode !== 'daily' && final.score > before;
      if (newBest) deviceStore.set(key, String(final.score));
      if (early) show({ ...(shown.current as CombineView), over: true });
      const isDaily = final.mode === 'daily' && !!final.daily;
      if (isDaily) {
        const summary = dailySummary(final.daily!, final, catalog());
        deviceStore.set(dailyRecordKey(final.daily!), JSON.stringify(summary));
      }
      setResult({
        final,
        best: Math.max(before, final.score),
        newBest,
        durationMs: r.durationMs ?? null,
        rank: isDaily ? (handle ? 'loading' : null) : null,
      });
      if (isDaily && handle) {
        combineRunApi.leaderboard(final.daily!).then(
          (rows) => {
            const i = rows.findIndex((x) => x.handle === handle);
            setResult((res) => res && { ...res, rank: i < 0 ? 'unranked' : { position: i + 1, total: rows.length } });
          },
          () => setResult((res) => res && { ...res, rank: 'error' }),
        );
      }
    } catch {
      say('Couldn’t bank the run. Check your connection and try again.');
    } finally {
      if (alive.current) setFinishing(false);
    }
  };

  // The "now playing" bar above the tabs (T-0552): the run carries on on
  // the server when the player closes the board, so remind them of it.
  const nowScore = view && !view.over ? (view.mode === 'daily' ? view.coreTurns ?? view.moves : view.score) : null;
  useEffect(() => {
    const id = runId.current;
    if (!id) return;
    if (nowScore == null || phase !== 'ready') return;
    setNowPlaying({
      game: 'combine',
      id,
      title: mode === 'daily' ? 'Combine · Daily' : `Combine · ${themeName}`,
      detail: mode === 'daily' ? `${nowScore} turn${nowScore === 1 ? '' : 's'}` : `${nowScore.toLocaleString('en')} pts`,
      href: { pathname: '/combine', params: mode === 'daily' ? { mode } : { mode, theme } },
      ...(mode === 'daily' ? { expiresAt: nextLocalMidnight() } : {}),
    });
  }, [nowScore, phase, mode, theme, themeName]);
  useEffect(() => {
    if (result && runId.current) clearNowPlaying('combine', runId.current);
  }, [result]);

  // The run ended on a move (or ended before it was banked, if the app
  // closed mid-finish): bank it.
  const over = phase === 'ready' && !!view?.over;
  useEffect(() => {
    if (!over || banked.current) return;
    banked.current = true;
    queueMicrotask(() => void finishRun(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);

  const share = async () => {
    const payload = result
      ? result.final.mode === 'daily' && result.final.daily
        ? dailyShare(dailySummary(result.final.daily, result.final, catalog()))
        : endlessShareText(result.final, catalog())
      : played
        ? dailyShare(played)
        : null;
    if (!payload) return;
    try {
      await Share.share({ title: payload.title, message: `${payload.text}\n${payload.url}` });
    } catch {
      // Dismissed, or no share sheet (web without navigator.share).
    }
  };

  return {
    day,
    phase,
    error,
    view,
    items,
    aff,
    startedAt,
    pendingCell,
    selected,
    setSelected,
    helperMode,
    setHelperMode,
    moveFrom,
    fx,
    notice,
    hint,
    dismissHint: () => setHint(null),
    result,
    played,
    finishing,
    handle,
    themeName,
    canDrag: () => !busy(),
    dropTile,
    toHold,
    tapSlot,
    tapCell,
    helper,
    pull,
    choose,
    cancelChoice,
    startDaily,
    endRun: () => void finishRun(true),
    playAgain: () => void load(true),
    retry: () => void load(),
    share,
  };
}

export type CombineRun = ReturnType<typeof useCombineRun>;

/** The view with one tile lifted from its slot and, for a place, set down. */
function optimistic(v: CombineView, o: Optimistic): CombineView {
  const tray = v.tray.slice();
  const hold = v.hold.slice();
  if (o.source === 'hold') hold[o.slot] = null;
  else tray[o.slot] = null;
  if (!o.place) return { ...v, tray, hold };
  const board = v.board.slice();
  board[o.cell] = o.tile;
  return { ...v, tray, hold, board };
}

function nextLocalMidnight(): number {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

function dailyRecordKey(day: string) {
  return `combine:daily:${day}`;
}

/** Today's finished daily on this device, if any (Play reads it too). */
export function readDailyRecord(day: string): DailyShareSummary | null {
  try {
    const raw = deviceStore.get(dailyRecordKey(day));
    return raw ? (JSON.parse(raw) as DailyShareSummary) : null;
  } catch {
    return null;
  }
}

function loadError(e: unknown): string {
  if (e instanceof CombineApiError) {
    if (e.status === 0) return 'Couldn’t reach the server. Check your connection.';
    if (e.status === 404) {
      console.warn('[combine] the move endpoint answered 404: it is dev-gated; set DEV_LOGIN_KEY in apps/app/.env.local and restart Metro.');
      return 'Combine isn’t available on this server yet.';
    }
    if (e.body?.reason === 'empty_manifest') return 'Today’s daily isn’t ready yet.';
    if (e.body?.error === 'day_not_open') return 'That day’s daily is closed.';
  }
  return 'Couldn’t start the game. Try again.';
}
