/**
 * Device prediction for Combine (T-0647; replaces T-0645's whole-theme
 * download). The server owns the run: its state, seed and rng, every deal
 * and every random choice. The app gets, per move, only:
 *
 *   - the run's state with the rng blinded and the undo snapshot left out
 *     (`redactState`): no seed, so no deal can be worked out ahead;
 *   - a "kit": the recipes whose ingredients are all within reach of the
 *     tiles in play (board, tray, hold), a few chain steps out, and the
 *     items they name (`predictKit`).
 *
 * With those, the app runs the same reducer on a blind rng and shows the
 * move at once. Any random draw throws `BlindRngError` (the move waits for
 * the server); the deal, the next mission and the game-over check are
 * skipped on a blind run and come with the server's answer, which the app
 * then adopts. `sameVisibleEvents` says whether the server's answer played
 * out as predicted, so the app knows whether to replay it.
 *
 * Matching is order-sensitive (the engine takes the first matching recipe,
 * biggest first, in `bundle.recipes` order), so every kit recipe carries
 * `ix`, its index in the server's bundle, and `kitBundle` rebuilds the
 * indices in that order. A recipe whose ingredients are all in play is
 * always in the kit, so a direct match is never missed; only a chain
 * deeper than KIT_DEPTH steps can be, and then the server's answer
 * disagrees and the app adopts it.
 */

import type { CombineItem, CombineRecipe } from "../types";
import type { Action, Event, GameState } from "./engine";
import type { ThemeBundle } from "./bundle";
import { hydrateBundle } from "./serialise";
import { BLIND_RNG } from "./rng";
import { canonicalJson } from "./fingerprint";
import { applyDiff, diffViews, type ViewDiff } from "../move-view";

/** Chain steps past the tiles in play that the kit covers. */
export const KIT_DEPTH = 3;

/** Actions the app may predict. The rest always wait for the server:
 *  they deal (swap, wipe-board), need the whole theme (hint) or the history's recipes (pull), or end
 *  the run. */
export const PREDICTABLE_ACTIONS: ReadonlySet<Action["type"]> = new Set<Action["type"]>([
  "place",
  "drop-on",
  "choose",
  "cancel-choice",
  "hold",
  "clear",
  "move",
  "promote",
  "shore",
  "unshore",
  "pluck-hold",
  "undo",
]);

export type KitRecipe = CombineRecipe & { ix: number };

export interface Kit {
  recipes: KitRecipe[];
  items: CombineItem[];
  /** Kit items used as tools somewhere, and finished goods (nothing uses them). */
  tools: string[];
  terminal: string[];
}

/** Each bundle's recipe → index, built once per bundle object. */
const indexOf = new WeakMap<ThemeBundle, Map<CombineRecipe, number>>();

function recipeIndex(bundle: ThemeBundle): Map<CombineRecipe, number> {
  let m = indexOf.get(bundle);
  if (!m) {
    m = new Map(bundle.recipes.map((r, i) => [r, i]));
    indexOf.set(bundle, m);
  }
  return m;
}

/** The tiles in play: what a move can touch. */
function inPlay(state: GameState): Set<string> {
  const out = new Set<string>();
  for (const v of state.board) if (v) out.add(v);
  for (const v of state.tray) if (v) out.add(v);
  for (const v of state.hold) if (v) out.add(v);
  for (const r of state.choosing?.options ?? []) {
    out.add(r.out);
    for (const x of r.all) out.add(x);
  }
  return out;
}

/** The recipes and items a move from `state` can reach, KIT_DEPTH chain steps out. */
export function kitIds(bundle: ThemeBundle, state: GameState): { recipes: Set<CombineRecipe>; items: Set<string> } {
  const items = inPlay(state);
  const recipes = new Set<CombineRecipe>();
  let frontier = [...items];
  for (let depth = 0; depth <= KIT_DEPTH && frontier.length; depth++) {
    const next: string[] = [];
    for (const x of frontier) {
      for (const r of bundle.byIngredient.get(x) ?? []) {
        if (recipes.has(r) || !r.all.every((p) => items.has(p))) continue;
        recipes.add(r);
        if (!items.has(r.out) && depth < KIT_DEPTH) next.push(r.out);
      }
    }
    for (const o of next) items.add(o);
    frontier = next;
  }
  for (const r of recipes) items.add(r.out);
  return { recipes, items };
}

/** The kit for `state`, less what `have` (the kit for the state before) already sent. */
export function predictKit(bundle: ThemeBundle, state: GameState, have?: GameState | null): Kit {
  const want = kitIds(bundle, state);
  const had = have ? kitIds(bundle, have) : null;
  const ix = recipeIndex(bundle);
  const recipes: KitRecipe[] = [];
  for (const r of want.recipes) if (!had?.recipes.has(r)) recipes.push({ ...r, ix: ix.get(r) ?? -1 });
  recipes.sort((a, b) => a.ix - b.ix);
  const items: CombineItem[] = [];
  const tools: string[] = [];
  const terminal: string[] = [];
  for (const id of want.items) {
    if (had?.items.has(id)) continue;
    const it = bundle.items.get(id);
    if (it) items.push(it);
    if (bundle.tools.has(id)) tools.push(id);
    if (bundle.terminal.has(id)) terminal.push(id);
  }
  return { recipes, items, tools, terminal };
}

/** What the app is sent of a run's state: the rng blinded, in the undo
 *  snapshot too (a board the player has already seen). */
export function redactState(state: GameState): GameState {
  const snap = state.lastSnapshot;
  return {
    ...state,
    rng: { ...BLIND_RNG },
    lastSnapshot: snap ? { ...snap, rng: { ...BLIND_RNG }, lastSnapshot: null } : null,
  };
}

/** Stands in for an undo snapshot that is just the state before the
 *  move, which the app already holds: most moves take one. */
export const PREV_SNAPSHOT = "prev";

/** The change from `prev` to `next` as the app is sent it (both redacted). */
export function predictDiff(prev: GameState, next: GameState): ViewDiff {
  const a = redactState(prev);
  const b = redactState(next);
  const d = diffViews(a, b);
  if (
    "lastSnapshot" in d.set &&
    b.lastSnapshot &&
    canonicalJson(b.lastSnapshot) === canonicalJson({ ...a, lastSnapshot: null })
  ) {
    d.set.lastSnapshot = PREV_SNAPSHOT;
  }
  return d;
}

/** The app's side of `predictDiff`: `prev` is the redacted state it holds. */
export function applyPredictDiff(prev: GameState, d: ViewDiff): GameState {
  const set = d.set.lastSnapshot === PREV_SNAPSHOT ? { ...d.set, lastSnapshot: { ...prev, lastSnapshot: null } } : d.set;
  return applyDiff(prev, { set, unset: d.unset });
}

/** The kit the app has collected, as a bundle the reducer reads. */
export function kitBundle(theme: ThemeBundle["theme"], kit: Kit): ThemeBundle {
  // Sorted into the server's order, then plain recipes again (a run's
  // state holds recipes, in the picker, and must match the server's).
  const recipes = [...kit.recipes].sort((a, b) => a.ix - b.ix).map(({ ix: _ix, ...r }) => r as CombineRecipe);
  const items = new Set(kit.items.map((i) => i.id));
  return hydrateBundle({
    theme,
    recipes,
    outputs: [...new Set(recipes.map((r) => r.out))],
    ingredients: [...new Set(recipes.flatMap((r) => r.all))],
    base: [],
    mid: [],
    tools: kit.tools.filter((t) => items.has(t)),
    terminal: kit.terminal.filter((t) => items.has(t)),
    items: kit.items,
  });
}

/** Add a kit delta to a collected kit (ids already held are kept). */
export function mergeKit(into: Kit, add: Kit): Kit {
  const recipes = new Map(into.recipes.map((r) => [r.ix, r]));
  for (const r of add.recipes) recipes.set(r.ix, r);
  const items = new Map(into.items.map((i) => [i.id, i]));
  for (const i of add.items) items.set(i.id, i);
  return {
    recipes: [...recipes.values()],
    items: [...items.values()],
    tools: [...new Set([...into.tools, ...add.tools])],
    terminal: [...new Set([...into.terminal, ...add.terminal])],
  };
}

/** The events a player sees play out on the board, minus what only the
 *  server decides (the deal, the next mission, game over). */
function visible(events: readonly Event[]): unknown[] {
  const out: unknown[] = [];
  for (const e of events) {
    switch (e.type) {
      case "dealt":
      case "over":
        break;
      case "mission-done":
      case "mission-failed":
        out.push({ type: e.type, id: e.mission.id });
        break;
      default:
        out.push(e);
    }
  }
  return out;
}

/** True when the server's answer played out as the device predicted. */
export function sameVisibleEvents(predicted: readonly Event[], actual: readonly Event[]): boolean {
  return canonicalJson(visible(predicted)) === canonicalJson(visible(actual));
}
