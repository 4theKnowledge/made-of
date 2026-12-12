/**
 * Device prediction for a Combine run (T-0647; replaces T-0645's whole-theme
 * download). The server owns the run: its seed, its rng, every deal and
 * every random choice. The app holds the run's state with the rng blinded
 * and a "kit": the recipes within reach of the tiles in play and the items
 * they name (packages/core/src/combine/engine/kit.ts). A move is predicted
 * with the server's own reducer on those and shown at once; it then goes to
 * `/move` (with `predict: true`) in order, one at a time, and each answer
 * brings the server's state change, the kit's new recipes, and whatever
 * only the server decides (the deal, the next mission, game over).
 *
 * A move the app can't predict (a random draw throws BlindRngError: a
 * level-up's helper grants, an auto-picked alternative, a "?" picked before
 * the server's order arrived; or an action that deals or needs the whole
 * theme) waits for the server as before. When an answer differs from what
 * was shown (a chain deeper than the kit, an admin edit mid-run), the
 * server's state is adopted and the moves predicted after it are dropped.
 */

import {
  affordances,
  applyPredictDiff,
  BlindRngError,
  catalog,
  diffViews,
  itemIds,
  kitBundle,
  mergeKit,
  PREDICTABLE_ACTIONS,
  reduce,
  sameVisibleEvents,
  thinClientView,
  type EngineAction,
  type EngineEvent,
  type GameState,
  type Kit,
  type ThemeBundle,
} from './core';
import {
  clog,
  type Action,
  type Affordances,
  type CatalogItem,
  type CombineView,
  type MoveResponse,
  type MoveViewResponse,
} from './api';

const EMPTY_KIT: Kit = { recipes: [], items: [], tools: [], terminal: [] };

/** A predicted move: what was shown, until the server's answer for it. */
interface Pending {
  action: Action;
  events: EngineEvent[];
  noop: boolean;
  sent: boolean;
}

export interface PredictedView {
  state: CombineView;
  affordances: Affordances;
  items: Record<string, CatalogItem>;
}

export class Predictor {
  /** The server's state as of its last answer, rng blinded. */
  private confirmed: GameState;
  /** `confirmed` with the pending moves applied: what the board shows. */
  private tip: GameState;
  private kit: Kit;
  private bundle: ThemeBundle;
  private readonly theme: ThemeBundle['theme'];
  private readonly scopeKnown: string[];
  /** Found in the run's scope, for a discovery's "first-ever". */
  private readonly known: Set<string>;
  /** The server's last affordances: the Journey sheet's examples and facts
   *  come from there (they need the player's whole collection). */
  private serverAff: Affordances;
  readonly pending: Pending[] = [];

  private constructor(view: MoveViewResponse) {
    this.confirmed = view.pstate as GameState;
    this.tip = this.confirmed;
    this.kit = (view.kit as Kit) ?? EMPTY_KIT;
    this.theme = view.theme as ThemeBundle['theme'];
    this.bundle = kitBundle(this.theme, this.kit);
    this.scopeKnown = view.scopeKnown ?? [];
    this.known = new Set([...(this.confirmed.lifetimeKnown ?? []), ...this.scopeKnown, ...this.confirmed.found]);
    this.serverAff = view.affordances;
  }

  /** From a `?predict=1` view; null when it carries no prediction data
   *  (an older server), and the run plays thin. */
  static from(view: MoveViewResponse): Predictor | null {
    if (!view.pstate || !view.kit || !view.theme) return null;
    return new Predictor(view);
  }

  /** What the board shows now. */
  current(): PredictedView {
    return this.viewOf(this.tip, null);
  }

  private viewOf(state: GameState, prevView: unknown, events: unknown[] = [], hint: unknown = null): PredictedView {
    const view = thinClientView(state, this.scopeKnown);
    const local = affordances(this.bundle, state, this.scopeKnown);
    return {
      state: view as unknown as CombineView,
      affordances: {
        ...(local as unknown as Affordances),
        missionExamples: this.serverAff.missionExamples,
        missionFacts: this.serverAff.missionFacts,
      },
      items: catalog(
        this.bundle,
        itemIds(this.bundle, [view, events, local, hint]),
        prevView ? itemIds(this.bundle, [prevView]) : undefined,
      ) as Record<string, CatalogItem>,
    };
  }

  /** The move predicted and shown now, as `/move` would answer it; null
   *  when only the server can make it (send it and wait). */
  predict(action: Action): (MoveResponse & { view: CombineView }) | null {
    if (!PREDICTABLE_ACTIONS.has(action.type)) return null;
    const prev = this.tip;
    const t0 = Date.now();
    let result;
    try {
      result = reduce(prev, this.bundle, action as EngineAction);
    } catch (e) {
      if (!(e instanceof BlindRngError)) clog('predict failed', action.type, String(e));
      return null;
    }
    const events = result.events;
    const noop = result.state === prev || (events.length > 0 && events.every((e) => e.type === 'nope'));
    this.pending.push({ action, events, noop, sent: false });
    const prevView = thinClientView(prev, this.scopeKnown);
    if (noop) {
      return {
        seq: 0,
        noop: true,
        events: events as unknown as MoveResponse['events'],
        diff: { set: {}, unset: [] },
        affordances: this.viewOf(prev, null).affordances,
        items: {},
        view: prevView as unknown as CombineView,
      };
    }
    this.tip = result.state;
    const next = this.viewOf(result.state, prevView, events);
    const found = events.flatMap((e) => (e.type === 'discovery' ? [e.out] : []));
    const discoveries: NonNullable<MoveResponse['discoveries']> = {};
    for (const out of found) {
      discoveries[out] = { firstLifetime: !this.known.has(out), fact: this.bundle.items.get(out)?.fact || null };
      this.known.add(out);
    }
    clog('predicted', action.type, `${Date.now() - t0}ms`, 'pending', this.pending.length);
    return {
      seq: 0,
      noop: false,
      events: events as unknown as MoveResponse['events'],
      diff: diffViews(prevView as object, next.state as object),
      affordances: next.affordances,
      items: next.items,
      ...(found.length ? { discoveries } : {}),
      view: next.state,
    };
  }

  /** The next predicted move to send, marked sent. */
  nextToSend(): Pending | null {
    const p = this.pending.find((x) => !x.sent) ?? null;
    if (p) p.sent = true;
    return p;
  }

  /** Take in the server's state change and kit from an answer. */
  private take(r: MoveResponse) {
    if (!r.noop && r.pdiff) this.confirmed = applyPredictDiff(this.confirmed, r.pdiff);
    const add = r.kit as Kit | undefined;
    if (add && (add.recipes.length || add.items.length)) {
      this.kit = mergeKit(this.kit, add);
      this.bundle = kitBundle(this.theme, this.kit);
    }
    this.serverAff = r.affordances;
    for (const id of this.confirmed.found) this.known.add(id);
  }

  /**
   * The server's answer to the oldest predicted move. `ok`: it played out
   * as shown, and the moves predicted since still do on the server's state
   * (now with its deal); the board takes the server's state quietly. Not
   * ok: the server's state stands and the later predictions are dropped.
   * `extra`: what only the server decided, to play now (game over).
   */
  answer(r: MoveResponse): { ok: boolean; extra: MoveResponse['events'] } {
    const entry = this.pending.shift();
    this.take(r);
    const actual = r.events as unknown as EngineEvent[];
    let ok = !!entry && entry.noop === r.noop && sameVisibleEvents(entry.events, actual);
    let tip = this.confirmed;
    if (ok) {
      for (const p of this.pending) {
        try {
          const res = reduce(tip, this.bundle, p.action as EngineAction);
          if (!sameVisibleEvents(p.events, res.events)) {
            ok = false;
            break;
          }
          tip = res.state;
        } catch {
          ok = false;
          break;
        }
      }
    }
    if (!ok) {
      clog('prediction differed from the server: adopting its state; dropping', this.pending.length, 'later moves');
      this.pending.length = 0;
      tip = this.confirmed;
    }
    this.tip = tip;
    return { ok, extra: r.events.filter((e) => e.type === 'over') };
  }

  /** An answer to a move the app didn't predict (nothing else pending). */
  adopt(r: MoveResponse) {
    this.take(r);
    this.pending.length = 0;
    this.tip = this.confirmed;
  }
}
