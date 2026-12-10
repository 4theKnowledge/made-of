/**
 * Pick tiles and build fresh trays, with a one-or-two-play guarantee.
 *
 * The dealer biases toward tiles that already fit the board, so games keep
 * moving. Every tray is checked before it is dealt: ~3 in 4 trays have a
 * tile that combines straight away, the rest need one set-up move.
 *
 * Four congestion-breaking rules:
 *   1. Pile detection widens with pile size — a pile of 4 is 3x more likely
 *      to trigger partner-picking than a pile of 2.
 *   2. Layer 2 prefers recipes that actually consume the heaviest pile tile.
 *   3. The dealer remembers the last few trays and rejects obvious repeats.
 *   4. A pathological-pile escape hatch forces a diversifying pick when the
 *      recent trays have all been pile-adjacent.
 */

import type { ItemKind } from "../db/schema";
import {
  couldMatchNear,
  matchAt,
  playsInOne,
  playsInTwo,
  tilesAdjacentToEmpty,
  type Board,
} from "./match";
import { pick, rand, type RngState } from "./rng";
import { DISCOVERED_WEIGHT, softPool, type SoftPool } from "./progression";
import type { ThemeBundle } from "./types";
import type { CombineRecipe } from "@made-of/core/combine/types";

/** Novelty dealer (T-0457). In endless, a tile that would complete a
 *  recipe the player has never made (this run or any earlier run) gets
 *  this weight multiplier; one that brings such a recipe within one tile
 *  of complete gets the smaller one. */
export const NOVEL_COMPLETE_WEIGHT = 3;
export const NOVEL_ADVANCE_WEIGHT = 1.5;
/** Weight for a part of a bigger never-made recipe: from
 *  `NOVEL_START_WEIGHT` with none of its parts in play, rising toward
 *  `NOVEL_COMPLETE_WEIGHT` as parts arrive. */
export const NOVEL_START_WEIGHT = 1.25;
/** At most this many trays in a row go by without offering a never-made
 *  recipe. On the last one, the dealer swaps tiles in to offer one. */
export const NOVEL_EVERY = 3;

/** Run-owned novelty clock (T-0457). Lives on `GameState.novelty` and
 *  is mutated in place by `dealTray`, like `recentTrays`. `since` counts
 *  consecutive trays that offered no never-made recipe. */
export interface NoveltyClock {
  since: number;
  /** A bigger never-made recipe the dealer is feeding parts for, as
   *  `recipeKey`. Late in a collection every recipe left needs 3–6 parts,
   *  which a 3-tile tray rarely lines up by chance. Cleared once its
   *  output is made. */
  focus?: string | null;
}

/** Stable key for a recipe within a bundle. */
export function recipeKey(r: CombineRecipe): string {
  return `${r.out}|${[...r.all].sort().join("+")}`;
}

/** How many trays back the dealer remembers for anti-repetition. */
const RECENT_TRAY_WINDOW = 2;

/** Soft cap on same-kind tiles on the board at once (T-0317). When a
 *  candidate's kind is already at this count on the board, it's filtered
 *  out of the layer's pool. If the filter empties the pool, the dealer
 *  falls back to the unfiltered list rather than block the deal — the cap
 *  is a preference, not a hard rule. Tools are exempt (own cap). */
const KIND_DIVERSITY_CAP = 2;

/** Recency penalty multipliers applied per-kind in `pickWeighted` (T-0317).
 *  A kind seen in the most recent tray is multiplied by `*_LAST`; a kind
 *  seen in the tray before that by `*_PREV`. Composes with
 *  `DISCOVERED_WEIGHT` and the manifest-partner bias. The goal is to stop
 *  consecutive trays from feeling same-kind. */
const RECENCY_PENALTY_LAST = 0.4;
const RECENCY_PENALTY_PREV = 0.7;

/** Per-item make-count penalty (T-0361). Applied in `pickWeighted` to
 *  non-base, non-tool items: weight multiplier is `1 / (1 + k * n)` where
 *  n is a decayed count of how many times that item has been made this
 *  run (see `MAKE_COUNT_DECAY` in `engine.ts`). Flattens the
 *  make-histogram without hard cutoffs — fresh n=5 gets ~57% weight,
 *  n=10 ~40%, n=20 ~25%. Base ingredients (water, wood) and tools are
 *  exempt: they *must* recur as ingredients. */
const MADE_COUNT_PENALTY_K = 0.15;

/** How many recent makes block their ingredients from the next tray
 *  (T-0361). With `recentMakes=['steel']` and steel's recipe = [iron,
 *  wood], iron+wood are filtered from the layer pool for this tray. The
 *  filter falls back to the unfiltered list if it empties the pool, same
 *  rule as the kind cap. Prevents "made steel → dealt iron+wood → made
 *  steel again" loops. */
const RECENT_MAKES_WINDOW = 3;

/** The dealer only knows about the state it needs — not the whole game. */
export interface DealerView {
  bundle: ThemeBundle;
  board: Board;
  tray: Array<string | null>;
  size: number;
  rng: RngState;
  /** Short memory of recent trays as sorted multisets, newest first. The
   *  caller owns this array; `dealTray` reads and mutates it in place. */
  recentTrays?: string[][];
  /** Items the player has discovered this run. Drives the reachability
   *  pool and the discovered-tile down-weight. */
  found: string[];
  /** Daily starting-board tiles (T-0391). Count as known for the
   *  reachability pool (so their partners get dealt) without counting as
   *  discovered for the down-weight. Empty / absent for other modes. */
  starters?: string[];
  /** Hold-zone contents, so a tool parked in the hold isn't dealt again. */
  hold?: Array<string | null>;
  /** Daily bonus row + progress (T-0393 goal slot targets bonus items
   *  once the core is complete). */
  bonus?: string[] | null;
  bonusFound?: string[];
  /** Daily find-list (T-0245). When present + `manifestPartnerBias > 0`,
   *  the weighted pick multiplies tiles that are direct partners of
   *  unfound manifest items by `1 + partnerBias`. Null = no bias. */
  manifest?: string[] | null;
  /** Subset of `manifest` already found; those items' partners drop
   *  out of the bias set so the dealer stops over-serving them. */
  manifestFound?: string[];
  /** Dealer weight multiplier for unfound-manifest partners. 0 disables.
   *  Clamped to [0, 2] at `newGame` time. */
  manifestPartnerBias?: number;
  /** Internal: non-null when the current pick should avoid partners of
   *  this piled tile. Set by the escape hatch. */
  _diversifyAway?: string | null;
  /** Internal: lazily-populated Set of `found` for O(1) membership during
   *  weighted-pick scoring. Built once per DealerView, shared across the
   *  many weighted-pick calls a single tray may make. */
  _foundSet?: Set<string>;
  /** Internal: lazily-computed soft-pool reachability. Built once per
   *  dealTray (iterates all recipes, expensive for 439-item themes),
   *  shared across the ~180+ pickOne calls per deal retry loop. */
  _softPool?: SoftPool;
  /** Lazily built per tray deal: ids of tiles edge-adjacent to at least
   *  one empty cell. Lets `pickOne` skip tiles that can't combine
   *  anywhere without scanning every cell (T-0380). The board is fixed
   *  for the life of one `dealTray` call. */
  _adjEmpty?: Set<string>;
  /** Internal: lazily-populated Set of tile ids that are direct partners
   *  (`in` sides) of recipes producing an unfound manifest item. Built
   *  once per `dealTray` and recomputed when manifest / manifestFound
   *  changes between deals (cheap: O(|recipes| * |manifest|)). */
  _manifestPartnerSet?: Set<string>;
  /** Internal: lazily-populated count of each `ItemKind` on the board
   *  right now (T-0317). Used by the kind-diversity cap. Tools excluded
   *  (they already have their own cap). Built once per `dealTray` and
   *  shared across the many `pickOne` calls. */
  _boardKindCounts?: Map<ItemKind, number>;
  /** Internal: lazily-populated per-kind weight multiplier derived from
   *  `recentTrays` (T-0317). Keys are kinds seen in the two most recent
   *  trays; missing keys mean "no penalty, 1.0". */
  _recentKindPenalty?: Map<ItemKind, number>;
  /** Per-item make-count map (T-0361). Keyed by item id; value is how
   *  many times that item has been made *this run*. Mirrors
   *  `GameState.madeCounts` — the engine passes it through
   *  `dealerViewFromState`. Missing key = 0. Drives the make-count
   *  penalty in `pickWeighted`. */
  madeCounts?: Record<string, number>;
  /** Recent makes, newest first (T-0361). Mirrors `GameState.recentMakes`,
   *  a ring buffer of the last ~8 outputs the player successfully made.
   *  The dealer uses the first `RECENT_MAKES_WINDOW` entries to block
   *  their ingredients from this tray's layer pools. */
  recentMakes?: string[];
  /** Internal: lazily-populated union of ingredients used by the recent
   *  makes within the window (T-0361). Base ingredients and tools are
   *  excluded from the set so they're never blocked. */
  _recentIngredientBlock?: Set<string>;
  /** Enable kind-diversity cap + recency penalty (T-0317). On for endless
   *  play, off for daily — the daily manifest solver has strict budget
   *  constraints and these biases can push specific day seeds past the
   *  solver's reach. Defaults to true when omitted so direct dealer tests
   *  and endless runs get the new behaviour by default. */
  diversify?: boolean;
  /** Scripted dealer queue (tutorial mode). When present, `dealTray` shifts
   *  from the front of this array to fill tray slots and skips the normal
   *  reachability / anti-pile / playsInOne heuristics entirely. The caller
   *  owns the array and mutates it in place (shift). Once empty, the dealer
   *  falls back to the normal flow — so a tutorial that outlives the script
   *  degrades into a regular run instead of hanging. */
  scripted?: string[];
  /** T-0279 / T-0280 simulator hook. When set, `pickWeighted` multiplies
   *  each candidate's baseline weight by `weightOverride(view, x)` before
   *  the random draw. Production never sets this — the research sim uses
   *  it to A/B test alternative dealer weightings without forking the
   *  reducer. Must be deterministic given `view` + `x`. */
  weightOverride?: (view: DealerView, tile: string) => number;
  /** Novelty dealer (T-0457). Non-null turns it on (endless only). The
   *  dealer steers toward recipes whose output is in neither `found` nor
   *  `lifetimeKnown`, and bumps `since` as trays go by without one. */
  novelty?: NoveltyClock | null;
  /** Items the player had discovered before this run (endless lifetime
   *  collection, frozen at run start). With `novelty` on, these count as
   *  known for the reachability pool and as already-made for novelty. */
  lifetimeKnown?: string[];
  /** Internal: novelty weights + never-made recipes, built once per deal
   *  from the board and hold. */
  _novelty?: NoveltyInfo;
  /** Open endless `make` missions (T-0458). With novelty on, the dealer
   *  feeds their parts first. */
  missionTargets?: string[];
  /** Internal: tray slots the novelty guarantee has already filled in
   *  this deal. */
  _lockedSlots?: Set<number>;
}

interface NoveltyInfo {
  /** Everything the player has made: lifetime collection + this run. */
  known: Set<string>;
  /** Could the player hold this tile? Raw, made before, or in play. */
  allowed: (x: string) => boolean;
  /** Recipes whose output is not in `known`. */
  recipes: CombineRecipe[];
  /** Per-tile weight multiplier (missing = 1). */
  weight: Map<string, number>;
  /** Distinct tiles on the board or in the hold right now. */
  present: Set<string>;
}

/** Build the novelty view for one deal. Board + hold only; the tray is
 *  what's being picked. */
function buildNovelty(view: DealerView): NoveltyInfo {
  const known = new Set<string>(view.lifetimeKnown ?? []);
  for (const id of view.found) known.add(id);
  const present = new Set<string>();
  for (const v of view.board) if (v) present.add(v);
  for (const v of view.hold ?? []) if (v) present.add(v);
  const recipes = view.bundle.recipes.filter((r) => !known.has(r.out));
  const base = new Set(view.bundle.base);
  const allowed = (x: string) => base.has(x) || known.has(x) || present.has(x);
  const weight = new Map<string, number>();
  const bump = (x: string, w: number) => {
    if ((weight.get(x) ?? 1) < w) weight.set(x, w);
  };
  for (const r of recipes) {
    if (r.all.length === 1) {
      // 1-input recipes fire by promoting a board tile: dealing the
      // input is one step from a new item.
      if (!present.has(r.all[0])) bump(r.all[0], NOVEL_ADVANCE_WEIGHT);
      continue;
    }
    // Only recipes the player could finish with what they can hold.
    if (!r.all.every(allowed)) continue;
    const missing = r.all.filter((x) => !present.has(x));
    if (missing.length === 0) continue;
    if (missing.length === 1) {
      bump(missing[0], NOVEL_COMPLETE_WEIGHT);
      continue;
    }
    const have = r.all.length - missing.length;
    const w = NOVEL_START_WEIGHT + (NOVEL_COMPLETE_WEIGHT - NOVEL_START_WEIGHT) * (have / r.all.length);
    for (const x of missing) bump(x, w);
  }
  return { known, allowed, recipes, weight, present };
}

function noveltyFor(view: DealerView): NoveltyInfo | null {
  if (!view.novelty) return null;
  if (!view._novelty) view._novelty = buildNovelty(view);
  return view._novelty;
}

/** T-0279 / T-0280 research hook. The engine composes `DealerView` on
 *  every deal from internal state (see `dealerViewFromState`); the sim
 *  can set this callback to attach a `weightOverride` without plumbing a
 *  field through `GameState`. Production never calls `setDealerWeightHook`.
 *  Null clears the override. */
let dealerWeightHook: ((view: DealerView) => DealerView["weightOverride"]) | null = null;
export function setDealerWeightHook(
  h: ((view: DealerView) => DealerView["weightOverride"]) | null,
): void {
  dealerWeightHook = h;
}
export function applyDealerWeightHook(view: DealerView): DealerView {
  if (dealerWeightHook) view.weightOverride = dealerWeightHook(view);
  return view;
}

/** Count how many of each reachable non-tool tile are on the board. */
/** Ids the reachability pool treats as known: discoveries plus any daily
 *  starters. Returns `found` itself when there are no starters so other
 *  modes behave exactly as before. */
function knownFor(view: DealerView): string[] {
  const lifetime = view.novelty && view.lifetimeKnown && view.lifetimeKnown.length > 0
    ? view.lifetimeKnown
    : null;
  if (!lifetime && !(view.starters && view.starters.length > 0)) return view.found;
  return [...view.found, ...(view.starters ?? []), ...(lifetime ?? [])];
}

function tallyBoard(view: DealerView): Map<string, number> {
  if (!view._softPool) view._softPool = softPool(view.bundle, knownFor(view));
  const inUse = view._softPool.pool;
  const counts = new Map<string, number>();
  for (const v of view.board) {
    if (!v) continue;
    if (view.bundle.tools.has(v)) continue;
    if (!inUse.has(v)) continue;
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return counts;
}

/** Build the set of direct recipe-partners of unfound manifest items
 *  (T-0245). A tile `x` is in the set iff some recipe `r` with
 *  `r.out ∈ manifest \ manifestFound` has `x ∈ r.all` and `x` is not
 *  itself a manifest item. Manifest items are excluded so the bias
 *  doesn't double up on the manifest tiles themselves (the player can
 *  make them directly when the dealer surfaces them via the normal
 *  reachability pool). */
function manifestPartnerSet(view: DealerView): Set<string> {
  const out = new Set<string>();
  const manifest = view.manifest;
  if (!manifest || manifest.length === 0) return out;
  const found = new Set(view.manifestFound ?? []);
  const manifestSet = new Set(manifest);
  const unfound = manifest.filter((m) => !found.has(m));
  if (unfound.length === 0) return out;
  const unfoundSet = new Set(unfound);
  for (const r of view.bundle.recipes) {
    if (!unfoundSet.has(r.out)) continue;
    for (const ing of r.all) {
      if (!manifestSet.has(ing)) out.add(ing);
    }
  }
  return out;
}

/** Look up a tile's `ItemKind` via the bundle. Returns null for ids the
 *  bundle doesn't know (shouldn't happen in practice but keeps the
 *  dealer defensive). */
function kindOf(view: DealerView, id: string): ItemKind | null {
  return view.bundle.items.get(id)?.kind ?? null;
}

/** Count each non-tool kind currently on the board (T-0317). */
function tallyBoardKinds(view: DealerView): Map<ItemKind, number> {
  const counts = new Map<ItemKind, number>();
  for (const v of view.board) {
    if (!v) continue;
    if (view.bundle.tools.has(v)) continue;
    const k = kindOf(view, v);
    if (!k) continue;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return counts;
}

/** Build the per-kind recency-penalty map from `recentTrays` (T-0317).
 *  Newest tray contributes the stronger penalty; the one before it the
 *  milder one. A kind in both trays takes the stronger (last) penalty. */
function buildRecentKindPenalty(view: DealerView): Map<ItemKind, number> {
  const out = new Map<ItemKind, number>();
  const recent = view.recentTrays ?? [];
  // Walk oldest → newest so newer penalties overwrite older ones.
  for (let i = Math.min(recent.length, 2) - 1; i >= 0; i--) {
    const penalty = i === 0 ? RECENCY_PENALTY_LAST : RECENCY_PENALTY_PREV;
    for (const id of recent[i]) {
      const k = kindOf(view, id);
      if (!k) continue;
      out.set(k, penalty);
    }
  }
  return out;
}

/** Build the set of ingredients used by recent makes within the window
 *  (T-0361). Only non-base, non-tool ingredients are included — base
 *  ingredients and tools are never blocked (would starve the dealer). */
function buildRecentIngredientBlock(view: DealerView): Set<string> {
  const out = new Set<string>();
  const recent = view.recentMakes;
  if (!recent || recent.length === 0) return out;
  const window = Math.min(recent.length, RECENT_MAKES_WINDOW);
  const recentSet = new Set(recent.slice(0, window));
  for (const r of view.bundle.recipes) {
    if (!recentSet.has(r.out)) continue;
    for (const ing of r.all) {
      if (!view.bundle.outputs.has(ing)) continue; // base ingredient: exempt
      if (view.bundle.tools.has(ing)) continue; // tool: exempt
      out.add(ing);
    }
  }
  return out;
}

/** Apply the recent-makes ingredient block to a candidate list (T-0361).
 *  Drops candidates whose id is in `_recentIngredientBlock`. Falls back to
 *  the original list if filtering empties it, same rule as the kind cap. */
function applyRecentMakesFilter(view: DealerView, arr: string[]): string[] {
  if (arr.length === 0) return arr;
  if (view.diversify === false) return arr;
  if (!view._recentIngredientBlock) {
    view._recentIngredientBlock = buildRecentIngredientBlock(view);
  }
  const block = view._recentIngredientBlock;
  if (block.size === 0) return arr;
  const filtered: string[] = [];
  for (const x of arr) {
    if (block.has(x)) continue;
    filtered.push(x);
  }
  return filtered.length > 0 ? filtered : arr;
}

/** Apply the kind-diversity cap to a candidate list (T-0317). Filters
 *  out tiles whose kind is already at `KIND_DIVERSITY_CAP` on the board.
 *  If the filter would empty the list, returns the original list
 *  unchanged so the dealer never deadlocks on a small reachable pool. */
function applyKindCap(view: DealerView, arr: string[]): string[] {
  if (arr.length === 0) return arr;
  if (view.diversify === false) return arr;
  if (!view._boardKindCounts) view._boardKindCounts = tallyBoardKinds(view);
  const counts = view._boardKindCounts;
  const filtered: string[] = [];
  for (const x of arr) {
    if (view.bundle.tools.has(x)) { filtered.push(x); continue; }
    const k = kindOf(view, x);
    if (!k) { filtered.push(x); continue; }
    if ((counts.get(k) ?? 0) >= KIND_DIVERSITY_CAP) continue;
    filtered.push(x);
  }
  return filtered.length > 0 ? filtered : arr;
}

/** Weighted pick: already-discovered tiles get `DISCOVERED_WEIGHT`,
 *  undiscovered ones get 1.0. Unfound-manifest partners (T-0245) get an
 *  additional `(1 + manifestPartnerBias)` multiplier so the dealer
 *  surfaces the parts a player needs to make the day's list. Reduces
 *  tray dominance of exhausted items so the player sees fresh things
 *  more often, without removing ingredients that may still be needed
 *  for future combos. Lazily caches `_foundSet` + `_manifestPartnerSet`
 *  on the view so the many pick calls per tray share one O(n)
 *  construction each. */
function pickWeighted(view: DealerView, arr: readonly string[]): string | undefined {
  if (arr.length === 0) return undefined;
  if (!view._foundSet) view._foundSet = new Set(view.found);
  const found = view._foundSet;
  const bias = view.manifestPartnerBias ?? 0;
  let partners: Set<string> | null = null;
  if (bias > 0 && view.manifest && view.manifest.length > 0) {
    if (!view._manifestPartnerSet) {
      view._manifestPartnerSet = manifestPartnerSet(view);
    }
    partners = view._manifestPartnerSet;
  }
  const override = view.weightOverride;
  if (!view._recentKindPenalty) {
    view._recentKindPenalty = view.diversify === false
      ? new Map()
      : buildRecentKindPenalty(view);
  }
  const recentKinds = view._recentKindPenalty;
  const madeCounts = view.madeCounts;
  const novel = noveltyFor(view);
  const weightFor = (x: string): number => {
    let w = found.has(x) ? DISCOVERED_WEIGHT : 1;
    if (novel) w *= novel.weight.get(x) ?? 1;
    if (partners && partners.has(x)) w *= 1 + bias;
    if (recentKinds.size > 0 && !view.bundle.tools.has(x)) {
      const k = kindOf(view, x);
      if (k) {
        const p = recentKinds.get(k);
        if (p != null) w *= p;
      }
    }
    // Make-count penalty (T-0361): only on recipe outputs (base ingredients
    // must recur); tools are always exempt. `madeCounts` missing or zero
    // means no penalty applies.
    if (madeCounts && view.bundle.outputs.has(x) && !view.bundle.tools.has(x)) {
      const n = madeCounts[x];
      if (n && n > 0) w *= 1 / (1 + MADE_COUNT_PENALTY_K * n);
    }
    if (override) w *= override(view, x);
    return w;
  };
  let total = 0;
  for (const x of arr) total += weightFor(x);
  if (total <= 0) return pick(view.rng, arr);
  let r = rand(view.rng) * total;
  for (const x of arr) {
    r -= weightFor(x);
    if (r <= 0) return x;
  }
  return arr[arr.length - 1];
}

/** The heaviest pile on the board, or null if nothing is piling. */
function heaviestPile(view: DealerView): { tile: string; count: number } | null {
  const counts = tallyBoard(view);
  let best: { tile: string; count: number } | null = null;
  for (const [tile, count] of counts) {
    if (count < 2) continue;
    if (!best || count > best.count) best = { tile, count };
  }
  return best;
}

/** Pick ONE tile for the tray. Prefers tiles that fit the board; falls
 *  through weighted strategies on each roll. */
export function pickOne(view: DealerView): string | null {
  if (!view._softPool) view._softPool = softPool(view.bundle, knownFor(view));
  const sp = view._softPool;
  const ING = sp.pool;
  const BASE = sp.basePool;
  const MID = sp.midPool;
  const recipes = sp.reachableRecipes.length ? sp.reachableRecipes : view.bundle.recipes;
  const A = { ING, BASE, MID, recipes };
  const onBoard = new Set(view.board.filter((v): v is string => Boolean(v)));
  const inTray = new Set(
    view.tray.filter((v): v is string => Boolean(v)),
  );
  const inHold = new Set((view.hold ?? []).filter((v): v is string => Boolean(v)));

  // Tools: never deal a duplicate of one already on the board, in the tray
  // or in the hold. There's no cap on how many different tools are out;
  // the hold zone is how players manage clutter (T-0391).
  const okTool = (x: string): boolean =>
    !view.bundle.tools.has(x) || (!onBoard.has(x) && !inTray.has(x) && !inHold.has(x));

  const roll = rand(view.rng);
  const pile = heaviestPile(view);

  // Escape hatch (diversify): the caller detected a pathological pile and
  // flagged this pick to avoid anything that touches it. Fall straight to
  // Layer 4-style raw/base picks, skipping anything from a recipe that
  // includes the piled tile.
  const divAway = view._diversifyAway ?? null;
  if (divAway) {
    const forbidden = new Set<string>([divAway]);
    for (const r of A.recipes) {
      if (!r.all.includes(divAway)) continue;
      for (const x of r.all) forbidden.add(x);
    }
    const safe = A.BASE.filter(
      (x) => okTool(x) && !view.bundle.tools.has(x) && !forbidden.has(x) && !inTray.has(x),
    );
    if (safe.length) return pickWeighted(view, safe) ?? null;
    const safeAny = [...A.ING].filter((x) => okTool(x) && !forbidden.has(x) && !inTray.has(x));
    if (safeAny.length) return pickWeighted(view, safeAny) ?? null;
    // Nothing diversifying available — fall through to normal picks.
  }

  // 0. If something is piling up on the board, pick a partner for it. The
  //    trigger window widens with pile size: pile 2 keeps the original ~15%
  //    window, pile 3 doubles it, pile 4+ triples it. Larger piles are
  //    more disruptive and the dealer should push harder to clear them.
  if (pile && pile.count >= 2) {
    const windowSize = pile.count >= 4 ? 0.45 : pile.count === 3 ? 0.30 : 0.15;
    const windowStart = 0.45;
    if (roll >= windowStart && roll < windowStart + windowSize) {
      const need: string[] = [];
      for (const r of A.recipes) {
        if (!r.all.includes(pile.tile)) continue;
        for (const x of r.all) {
          if (x === pile.tile) continue;
          if (!okTool(x)) continue;
          if (inTray.has(x)) continue;
          if (onBoard.has(x) && view.bundle.tools.has(x)) continue;
          need.push(x);
        }
      }
      if (need.length) return pickWeighted(view, applyKindCap(view, applyRecentMakesFilter(view, need))) ?? null;
    }
  }

  // 1. Something that would combine right now on some empty cell.
  if (roll < 0.45) {
    const cands: string[] = [];
    for (const x of A.ING) {
      if (!okTool(x)) continue;
      if (inTray.has(x)) continue;
      // Does it combine somewhere? Cheap necessary check first: some
      // partner of x must sit next to an empty cell.
      if (!view._adjEmpty) view._adjEmpty = tilesAdjacentToEmpty(view.board, view.size);
      if (!couldMatchNear(view.bundle, x, view._adjEmpty)) continue;
      let fits = false;
      for (let i = 0; i < view.board.length; i++) {
        if (view.board[i]) continue;
        if (matchAt(view.bundle, view.board, i, x, view.size)) {
          fits = true;
          break;
        }
      }
      if (fits) cands.push(x);
    }
    if (cands.length) return pickWeighted(view, applyKindCap(view, applyRecentMakesFilter(view, cands))) ?? null;
  }

  // 2. A partner for something already on the board. When there is a pile,
  //    prefer recipes that *consume the piled tile specifically* over
  //    recipes that merely share any ingredient with the board — otherwise
  //    the pool is dominated by irrelevant partners that keep the pile
  //    stuck.
  if (roll < 0.8) {
    const pileFirst: string[] = [];
    const otherOnBoard: string[] = [];
    for (const r of A.recipes) {
      const includesPile = pile ? r.all.includes(pile.tile) : false;
      const touchesBoard = r.all.some((x) => onBoard.has(x));
      if (!includesPile && !touchesBoard) continue;
      for (const x of r.all) {
        if (onBoard.has(x)) continue;
        if (!okTool(x)) continue;
        if (inTray.has(x)) continue;
        if (includesPile) pileFirst.push(x);
        else otherOnBoard.push(x);
      }
    }
    // If there's a pile and we've got pile-combining partners, weight
    // heavily toward them (3:1) rather than all-or-nothing — occasional
    // "wrong" partners still help by introducing variety.
    if (pileFirst.length && otherOnBoard.length && rand(view.rng) < 0.75) {
      return pickWeighted(view, applyKindCap(view, applyRecentMakesFilter(view, pileFirst))) ?? null;
    }
    if (pileFirst.length) return pickWeighted(view, applyKindCap(view, applyRecentMakesFilter(view, pileFirst))) ?? null;
    if (otherOnBoard.length) return pickWeighted(view, applyKindCap(view, applyRecentMakesFilter(view, otherOnBoard))) ?? null;
  }

  // 3. A made thing from this age — starts a chain next time.
  if (roll < 0.88) {
    const mid = A.MID.filter((x) => okTool(x));
    if (mid.length) {
      return pickWeighted(view, applyKindCap(view, applyRecentMakesFilter(view, mid))) ?? null;
    }
  }

  // 4. A raw thing for this age; occasionally allow tools too.
  const base = A.BASE.filter(
    (x) => okTool(x) && !view.bundle.tools.has(x),
  );
  const pool =
    rand(view.rng) < 0.25 ? A.BASE.filter((x) => okTool(x)) : base;
  if (pool.length) return pickWeighted(view, applyKindCap(view, applyRecentMakesFilter(view, pool))) ?? null;
  const anyOk = [...A.ING].filter((x) => okTool(x));
  return pickWeighted(view, applyKindCap(view, applyRecentMakesFilter(view, anyOk.length ? anyOk : [...A.ING]))) ?? null;
}

/** Canonical fingerprint for a tray — sorted multiset of non-null tiles. */
function trayKey(tray: Array<string | null>): string[] {
  return tray.filter((v): v is string => Boolean(v)).sort();
}

/** Two tray fingerprints match exactly? */
function sameTray(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Should we trigger the pathological-pile escape hatch? Fires when:
 *   - a pile of ≥4 is on the board, and
 *   - every tray in `recentTrays` was pile-adjacent (contained the pile
 *     tile or one of its partners).
 *  In that case, at least one slot in the next tray will be a diversifying
 *  pick that avoids the pile's recipe graph. */
function shouldDiversify(
  view: DealerView,
  pile: { tile: string; count: number } | null,
): boolean {
  if (!pile || pile.count < 4) return false;
  const recent = view.recentTrays ?? [];
  if (recent.length < RECENT_TRAY_WINDOW) return false;
  if (!view._softPool) view._softPool = softPool(view.bundle, knownFor(view));
  const partners = new Set<string>([pile.tile]);
  for (const r of view._softPool.reachableRecipes) {
    if (!r.all.includes(pile.tile)) continue;
    for (const x of r.all) partners.add(x);
  }
  return recent.every((t) => t.some((id) => partners.has(id)));
}

/**
 * Fill the tray with three tiles so that at least one combine is reachable
 * within two placements. Target distribution: ~75% of trays have a move
 * on the first placement; the rest need one set-up move.
 *
 * Writes the result in-place into `view.tray` (so callers that share the
 * tray array see the changes), then returns the same array.
 */
/** Deal a fresh tray. For daily runs, also guarantees a goal tile
 *  (T-0393): see `applyGoalSlot`. */
export function dealTray(view: DealerView): Array<string | null> {
  view._lockedSlots = undefined;
  dealTrayInner(view);
  applyGoalSlot(view);
  applyNoveltySlot(view);
  return view.tray;
}

/** Does board + hold + tray hold every ingredient of some never-made
 *  recipe? (A 1-input recipe counts once its input is in play: it fires
 *  by promote.) */
function offersNovel(info: NoveltyInfo, tray: ReadonlyArray<string | null>): boolean {
  const inv = new Set(info.present);
  for (const v of tray) if (v) inv.add(v);
  return info.recipes.some((r) => r.all.every((x) => inv.has(x)));
}

/** Novelty guarantee (T-0457). Endless only.
 *
 *  1. Focus: while the dealer is feeding a bigger never-made recipe, make
 *     sure each tray carries one of its missing parts.
 *  2. Clock: if this tray offers a never-made recipe, reset the clock.
 *     Otherwise, once `NOVEL_EVERY` trays in a row would have gone
 *     without one, put the missing parts (one or two tiles) of such a
 *     recipe in the tray. If every recipe left needs three or more parts,
 *     pick one as the focus instead.
 *
 *  Parts are limited to things the player could already hold (raw
 *  ingredients, anything made before, anything in play), so the dealer
 *  never hands over an item the player hasn't unlocked. All choices use
 *  the run's RNG. */
function applyNoveltySlot(view: DealerView): void {
  const clock = view.novelty;
  if (!clock) return;
  if (view.scripted && view.scripted.length > 0) return;
  const info = noveltyFor(view);
  if (!info) return;
  const tray = view.tray;
  const out = new Set(
    [...view.board, ...(view.hold ?? [])].filter((v): v is string => v != null),
  );
  const usable = (x: string) =>
    info.allowed(x) && !(view.bundle.tools.has(x) && out.has(x));

  // 1. Feed the focus recipe. A focus ends once its output is made
  // (this run for a mission target, ever otherwise).
  const targets = new Set(view.missionTargets ?? []);
  const found = new Set(view.found);
  const live = (r: CombineRecipe) =>
    r.all.every(usable) && (targets.has(r.out) ? !found.has(r.out) : !info.known.has(r.out));
  let focus = clock.focus
    ? view.bundle.recipes.find((r) => recipeKey(r) === clock.focus) ?? null
    : null;
  if (focus && !live(focus)) focus = null;
  // Missions come first: switch to an open mission target if the focus
  // isn't one.
  if (targets.size > 0 && !(focus && targets.has(focus.out))) {
    const options = view.bundle.recipes
      .filter((r) => targets.has(r.out) && live(r))
      .map((r) => ({ key: recipeKey(r), missing: r.all.filter((x) => !info.present.has(x)).length }))
      .sort((a, b) => a.missing - b.missing || a.key.localeCompare(b.key));
    if (options.length > 0) {
      const best = options.filter((o) => o.missing === options[0].missing);
      const key = best[Math.floor(rand(view.rng) * best.length)].key;
      focus = view.bundle.recipes.find((r) => recipeKey(r) === key) ?? null;
    }
  }
  clock.focus = focus ? recipeKey(focus) : null;
  if (focus) {
    const missing = focus.all.filter((x) => !info.present.has(x));
    if (missing.length > 0 && !missing.some((x) => tray.includes(x))) {
      const part = missing.slice().sort()[Math.floor(rand(view.rng) * missing.length)];
      placeParts(view, [part]);
    }
  }

  // 2. Clock.
  if (offersNovel(info, tray)) {
    clock.since = 0;
    return;
  }
  if (clock.since + 1 < NOVEL_EVERY) {
    clock.since++;
    return;
  }
  const near: string[][] = [];
  for (const r of info.recipes) {
    const missing = r.all.filter((x) => !info.present.has(x));
    if (missing.length === 0 || missing.length > 2 || missing.length >= tray.length) continue;
    if (!missing.every(usable)) continue;
    near.push(missing);
  }
  if (near.length > 0) {
    const fewest = Math.min(...near.map((m) => m.length));
    const pool = near
      .filter((m) => m.length === fewest)
      .map((m) => m.slice().sort())
      .sort((a, b) => a.join("+").localeCompare(b.join("+")));
    placeParts(view, pool[Math.floor(rand(view.rng) * pool.length)]);
    clock.since = 0;
    return;
  }
  // Nothing new is within two tiles: start feeding a bigger recipe.
  // Prefer the fewest parts still missing, then the smallest recipe.
  if (!clock.focus) {
    const candidates = info.recipes
      .filter((r) => r.all.length > 1 && r.all.every(usable))
      .map((r) => ({ r, missing: r.all.filter((x) => !info.present.has(x)).length }))
      .filter((c) => c.missing > 0);
    if (candidates.length > 0) {
      const best = Math.min(...candidates.map((c) => c.missing * 10 + c.r.all.length));
      const pool = candidates
        .filter((c) => c.missing * 10 + c.r.all.length === best)
        .map((c) => recipeKey(c.r))
        .sort();
      clock.focus = pool[Math.floor(rand(view.rng) * pool.length)];
      const r = info.recipes.find((x) => recipeKey(x) === clock.focus)!;
      const missing = r.all.filter((x) => !info.present.has(x) && !tray.includes(x));
      if (missing.length > 0) placeParts(view, [missing.slice().sort()[0]]);
      clock.since = 0;
      return;
    }
  }
  // Nothing to offer. Keep the clock high so the next tray tries again.
  clock.since++;
}

/** Put `parts` (one or two tiles) into the tray, choosing slots that keep
 *  the tray playable within one placement where possible, as the daily
 *  goal slot does. Never overwrites a part placed for the same reason in
 *  this deal. */
function placeParts(view: DealerView, parts: string[]): void {
  const tray = view.tray;
  const wasPlayable = playsInOne(view.bundle, view.board, tray, view.size);
  const slotSets: number[][] = [];
  if (parts.length === 1) {
    for (let i = 0; i < tray.length; i++) slotSets.push([i]);
  } else {
    for (let i = 0; i < tray.length; i++) {
      for (let j = i + 1; j < tray.length; j++) slotSets.push([i, j]);
    }
  }
  const locked = view._lockedSlots ?? (view._lockedSlots = new Set<number>());
  const free = slotSets.filter((slots) => slots.every((i) => !locked.has(i)));
  const sets = free.length > 0 ? free : slotSets;
  let chosen = sets[sets.length - 1];
  for (const slots of sets) {
    const trial = tray.slice();
    slots.forEach((slot, k) => { trial[slot] = parts[k]; });
    if (!wasPlayable || playsInOne(view.bundle, view.board, trial, view.size)) {
      chosen = slots;
      break;
    }
  }
  chosen.forEach((slot, k) => {
    tray[slot] = parts[k];
    locked.add(slot);
  });
}

/** Ingredients of the recipes for the daily's current targets: unfound
 *  core items, or unfound bonus items once the core is complete. Empty
 *  for non-daily runs. */
function goalTiles(view: DealerView): Set<string> {
  const out = new Set<string>();
  const manifest = view.manifest ?? [];
  if (manifest.length === 0) return out;
  const coreFound = new Set(view.manifestFound ?? []);
  let targets = manifest.filter((m) => !coreFound.has(m));
  if (targets.length === 0) {
    const bonusFound = new Set(view.bonusFound ?? []);
    targets = (view.bonus ?? []).filter((m) => !bonusFound.has(m));
  }
  if (targets.length === 0) return out;
  const t = new Set(targets);
  for (const r of view.bundle.recipes) {
    if (!t.has(r.out)) continue;
    for (const x of r.all) if (!t.has(x)) out.add(x);
  }
  return out;
}

/** Daily goal slot (T-0393). If no tray tile is an ingredient of a
 *  current target, replace one slot with such an ingredient, chosen with
 *  the day's RNG so it's identical for every player. The ingredient may
 *  sit outside the normal reachability pool (that's the point: the
 *  player knows the recipe but can't otherwise get the part). Prefers a
 *  slot whose replacement keeps the tray playable within one placement.
 *  Never duplicates a tool. */
function applyGoalSlot(view: DealerView): void {
  if (view.scripted && view.scripted.length > 0) return;
  const goal = goalTiles(view);
  if (goal.size === 0) return;
  const tray = view.tray;
  if (tray.some((x) => x != null && goal.has(x))) return;
  const out = new Set(
    [...view.board, ...(view.hold ?? []), ...tray].filter((v): v is string => v != null),
  );
  const candidates = [...goal]
    .filter((x) => !(view.bundle.tools.has(x) && out.has(x)))
    .sort();
  if (candidates.length === 0) return;
  const tile = candidates[Math.floor(rand(view.rng) * candidates.length)];
  const wasPlayable = playsInOne(view.bundle, view.board, tray, view.size);
  let slot = tray.length - 1;
  for (let i = 0; i < tray.length; i++) {
    const trial = tray.slice();
    trial[i] = tile;
    if (!wasPlayable || playsInOne(view.bundle, view.board, trial, view.size)) {
      slot = i;
      break;
    }
  }
  tray[slot] = tile;
}

function dealTrayInner(view: DealerView): Array<string | null> {
  // Scripted dealer (tutorial): consume from the front of the queue and
  // skip every heuristic. If the queue runs out mid-tray, top up the
  // remaining slots with `pickOne` so the tutorial degrades gracefully
  // instead of handing the player a half-empty tray.
  if (view.scripted && view.scripted.length > 0) {
    for (let i = 0; i < view.tray.length; i++) {
      if (view.scripted.length > 0) {
        // An empty string scripts an empty slot (T-0400 lessons deal
        // partial trays).
        view.tray[i] = view.scripted.shift() || null;
      } else {
        view.tray[i] = pickOne(view);
      }
    }
    return view.tray;
  }
  // Build the found-set + soft pool once per tray so subsequent pickOne
  // spreads (which shallow-copy the view) share the same references
  // instead of rebuilding them per pick.
  if (!view._foundSet) view._foundSet = new Set(view.found);
  if (!view._softPool) view._softPool = softPool(view.bundle, knownFor(view));
  noveltyFor(view);
  if (!view._adjEmpty) view._adjEmpty = tilesAdjacentToEmpty(view.board, view.size);
  const writeTray = (next: Array<string | null>): Array<string | null> => {
    for (let i = 0; i < view.tray.length; i++) view.tray[i] = next[i];
    return view.tray;
  };
  const recordTray = (final: Array<string | null>): void => {
    if (!view.recentTrays) return;
    view.recentTrays.unshift(trayKey(final));
    while (view.recentTrays.length > RECENT_TRAY_WINDOW) view.recentTrays.pop();
  };
  const wantOne = rand(view.rng) < 0.75;
  const pile = heaviestPile(view);
  const diversify = shouldDiversify(view, pile);
  let fallback: Array<string | null> | null = null;

  for (let k = 0; k < 60; k++) {
    const next: Array<string | null> = [];
    for (let s = 0; s < 3; s++) {
      // On diversify runs, force the first slot off the pile's recipe
      // graph. The remaining slots pick normally so the tray still has
      // some board-aware tiles.
      const diversifyAway = diversify && s === 0 && pile ? pile.tile : null;
      next.push(
        pickOne({ ...view, tray: next, _diversifyAway: diversifyAway }),
      );
    }
    writeTray(next);

    // Avoid trays of three-of-the-same for the first 40 tries.
    const nonNull = next.filter((v): v is string => Boolean(v));
    if (k < 40 && new Set(nonNull).size < nonNull.length) continue;

    // Avoid obvious repeats of recent trays for the first 40 tries.
    if (k < 40 && view.recentTrays?.length) {
      const key = trayKey(next);
      if (view.recentTrays.some((t) => sameTray(t, key))) continue;
    }

    const one = playsInOne(view.bundle, view.board, next, view.size);
    if (one && (wantOne || k > 30)) {
      recordTray(next);
      return view.tray;
    }
    if (!one && playsInTwo(view.bundle, view.board, next, view.size)) {
      if (!wantOne) {
        recordTray(next);
        return view.tray;
      }
      if (!fallback) fallback = next.slice();
    }
  }

  if (fallback) {
    writeTray(fallback);
    recordTray(fallback);
    return view.tray;
  }

  // Last resort: hand over both halves of a two-ingredient recipe from the
  // current reachable pool plus one pick.
  if (!view._softPool) view._softPool = softPool(view.bundle, knownFor(view));
  // Skip recipes whose halves would duplicate a tool already out.
  const outTools = new Set(
    [...view.board, ...(view.hold ?? [])].filter(
      (v): v is string => v != null && view.bundle.tools.has(v),
    ),
  );
  const twos = view._softPool.reachableRecipes
    .filter((r) => r.all.length === 2 && !r.all.some((x) => outTools.has(x)))
    .slice();
  // Fisher-Yates with our RNG so order stays deterministic.
  for (let i = twos.length - 1; i > 0; i--) {
    const j = Math.floor(rand(view.rng) * (i + 1));
    [twos[i], twos[j]] = [twos[j], twos[i]];
  }
  for (const r of twos) {
    const extra = pickOne({ ...view, tray: [r.all[0], r.all[1], null] });
    const trial: Array<string | null> = [r.all[0], r.all[1], extra];
    if (
      playsInOne(view.bundle, view.board, trial, view.size) ||
      playsInTwo(view.bundle, view.board, trial, view.size)
    ) {
      // Shuffle so the two halves aren't always in slots 0/1.
      for (let i = trial.length - 1; i > 0; i--) {
        const j = Math.floor(rand(view.rng) * (i + 1));
        [trial[i], trial[j]] = [trial[j], trial[i]];
      }
      writeTray(trial);
      recordTray(trial);
      return view.tray;
    }
  }

  // Give up — the board must be nearly full.
  return view.tray;
}
