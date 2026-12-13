/**
 * Daily manifest solver (T-0242, reworked in T-0379/T-0380/T-0383).
 *
 * Builds each day's frozen core + bonus find lists.
 *
 *   1. `reachableSet` / `isReachable`: static closure. Can a daily run
 *      obtain the item at all, given any non-terminal can be a starter?
 *   2. `simulateReachable`: a seeded headless bot plays the real reducer
 *      and dealer. Used two ways:
 *        - difficulty: each item's solve rate over `DIFFICULTY_SEEDS`
 *          seeds (`computeDifficulty*`), cached per bundle in Postgres
 *          (difficulty-db.ts). Items the bot never makes are excluded.
 *        - verification: the day's core list is replayed on the player's
 *          real seed and partner bias before it's scheduled.
 *   3. `buildManifest`: splits the pool into a core band (easier) and a
 *      bonus band (harder) by expected turns, samples the core with
 *      rotation + precursor clusters, verifies it, then fills the bonus
 *      row from the harder band.
 */

import type { ThemeBundle } from "./types";
import type { CombineRecipe, ThemeKey } from "@made-of/core/combine/types";
import { DEFAULT_MANIFEST_SIZE, type DailyConfig } from "./daily-config";
import { ENGINE_VERSION, newGame, reduce, type GameState } from "./engine";
import { matchAt } from "./match";
import { isEndgameSize } from "@made-of/core/combine/recipe-size";

/* ========================================================================
 * Static reachability (transitive closure)
 * ====================================================================== */

const reachableCache = new WeakMap<ThemeBundle, Set<string>>();

/** Every id a daily run can obtain in principle: forward fixpoint closure
 *  from every non-terminal item (any of them can be a daily starter since
 *  T-0391, and the dealer treats starters as known), firing any recipe
 *  whose ingredients are all known until nothing changes. Cached per
 *  bundle reference. This is only a cheap pre-filter; the seeded sims
 *  decide what's actually usable.
 *
 *  (T-0379 replaced a recursive walk whose cycle guard wrongly marked
 *  ~25% of the Everything theme unreachable.) */
export function reachableSet(bundle: ThemeBundle): Set<string> {
  const hit = reachableCache.get(bundle);
  if (hit) return hit;
  const known = new Set<string>([...bundle.base, ...bundle.ingredients]);
  let pending = bundle.recipes.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const next: CombineRecipe[] = [];
    for (const r of pending) {
      if (known.has(r.out)) continue;
      if (r.all.every((x) => known.has(x))) {
        known.add(r.out);
        changed = true;
      } else {
        next.push(r);
      }
    }
    pending = next;
  }
  reachableCache.set(bundle, known);
  return known;
}

/** Is `id` buildable from `bundle.base` using only `bundle.recipes`?
 *  The `cache` parameter is accepted for call-site compatibility and
 *  ignored; results are cached per bundle by `reachableSet`. */
export function isReachable(
  id: string,
  bundle: ThemeBundle,
  _cache?: Map<string, boolean>,
): boolean {
  return reachableSet(bundle).has(id);
}

/* ========================================================================
 * Deterministic RNG (mirrors daily-schedule.ts)
 * ====================================================================== */

function hashStr(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = t;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/* ========================================================================
 * Headless simulator
 * ====================================================================== */

/** Options for `simulateReachable`. */
export interface SimOptions {
  /** Game RNG seed. Defaults to `dailySeed(day)` (the player's seed for
   *  that day). Pass explicitly when `day` is a salted solver key. */
  seed?: number;
  /** Dealer partner-bias, matching what players get from the payload's
   *  `config.manifest.partnerBias`. Defaults to 0. */
  partnerBias?: number;
}

/** Per-bundle lookup tables the sim reuses across every run. */
interface SimIndex {
  byOutput: Map<string, CombineRecipe[]>;
  /** Single-input recipes keyed by their one ingredient (promote targets). */
  promoteBy: Map<string, CombineRecipe[]>;
}

const simIndexCache = new WeakMap<ThemeBundle, SimIndex>();

function simIndex(bundle: ThemeBundle): SimIndex {
  const hit = simIndexCache.get(bundle);
  if (hit) return hit;
  const byOutput = new Map<string, CombineRecipe[]>();
  const promoteBy = new Map<string, CombineRecipe[]>();
  for (const r of bundle.recipes) {
    let l = byOutput.get(r.out);
    if (!l) byOutput.set(r.out, (l = []));
    l.push(r);
    if (r.all.length === 1) {
      let p = promoteBy.get(r.all[0]);
      if (!p) promoteBy.set(r.all[0], (p = []));
      p.push(r);
    }
  }
  const idx = { byOutput, promoteBy };
  simIndexCache.set(bundle, idx);
  return idx;
}

/** Target tiers for one "unfound" set: tier 0 = unfound manifest items,
 *  1 = direct precursors (one hop), 2 = transitive precursors. `useful`
 *  holds every ingredient of a recipe producing any tiered item. */
interface SimTargets {
  tier: Map<string, 0 | 1 | 2>;
  useful: Set<string>;
}

function simTargets(bundle: ThemeBundle, idx: SimIndex, unfound: string[]): SimTargets {
  const tier = new Map<string, 0 | 1 | 2>();
  for (const u of unfound) tier.set(u, 0);
  // Direct precursors.
  for (const u of unfound) {
    for (const r of idx.byOutput.get(u) ?? []) {
      for (const p of r.all) {
        if (!bundle.outputs.has(p) || tier.has(p)) continue;
        tier.set(p, 1);
      }
    }
  }
  // Transitive precursors.
  const stack = [...tier.keys()];
  while (stack.length > 0) {
    const t = stack.pop()!;
    for (const r of idx.byOutput.get(t) ?? []) {
      for (const p of r.all) {
        if (!bundle.outputs.has(p) || tier.has(p)) continue;
        tier.set(p, 2);
        stack.push(p);
      }
    }
  }
  const useful = new Set<string>();
  for (const t of tier.keys()) {
    for (const r of idx.byOutput.get(t) ?? []) for (const p of r.all) useful.add(p);
  }
  return { tier, useful };
}

/** Can a helper-aware auto-player produce every item in `manifest`
 *  within `turnBudget` turns from one deterministic seed? Returns the
 *  number of turns taken, or null on failure.
 *
 *  The sim runs in debug mode so swap/clear bypass per-run helper
 *  counters, and enforces its own conservative helper budget
 *  (`SIM_SWAP_BUDGET`, `SIM_CLEAR_BUDGET`) so it can't solve things a
 *  player couldn't.
 *
 *  Policy each turn, in priority order:
 *    1. Promote or place to make an unfound manifest item.
 *    2. Promote or place to make a direct precursor (one hop away).
 *    3. Promote or place to make any transitive precursor.
 *    4. Swap if the whole tray is useless (budgeted).
 *    5. Clear a useless board tile once the board is >60% full (budgeted).
 *    6. Any legal placement, preferring a cell away from useful tiles.
 *  Whenever the engine opens a picker (`choosing`), pick the option with
 *  the best tier.
 *
 *  A seeded sim is a heuristic, not a guarantee: a real player's RNG
 *  diverges from the bot's on the first different move. That's why
 *  difficulty is measured as a solve rate over several seeds. */
export function simulateReachable(
  manifest: string[],
  bundle: ThemeBundle,
  theme: ThemeKey,
  day: string,
  turnBudget: number,
  opts: SimOptions = {},
): number | null {
  if (manifest.length === 0) return 0;
  const idx = simIndex(bundle);
  const { state: initial } = newGame(theme, bundle, {
    mode: "daily",
    daily: day,
    size: 6,
    manifest,
    ...(opts.seed != null ? { seed: opts.seed } : {}),
    manifestPartnerBias: opts.partnerBias ?? 0,
  });
  let state = initial;
  state.debug = true;
  let swapsUsed = 0;
  let clearsUsed = 0;
  let stuckFor = 0;
  let targetsKey = "";
  let targets: SimTargets = { tier: new Map(), useful: new Set() };

  const resolveChoosing = () => {
    let guard = 0;
    while (state.choosing && guard++ < 4) {
      let best = 0;
      let bestTier = 9;
      state.choosing.options.forEach((o, i) => {
        const t = targets.tier.get(o.out);
        if (t != null && t < bestTier) {
          bestTier = t;
          best = i;
        }
      });
      state = reduce(state, bundle, { type: "choose", outputIndex: best }).state;
    }
  };

  for (let turn = 0; turn < turnBudget; turn++) {
    if (state.manifestFound.length >= manifest.length) return turn;
    if (state.over) return null;

    const foundSet = new Set(state.manifestFound);
    const unfound = manifest.filter((m) => !foundSet.has(m));
    const key = unfound.join("|");
    if (key !== targetsKey) {
      targetsKey = key;
      targets = simTargets(bundle, idx, unfound);
    }

    // Best promote and best placement, each by tier (first hit wins ties).
    let promoteCell = -1;
    let promoteTier = 9;
    for (let cell = 0; cell < state.board.length && promoteTier > 0; cell++) {
      const tile = state.board[cell];
      if (tile == null) continue;
      for (const r of idx.promoteBy.get(tile) ?? []) {
        const t = targets.tier.get(r.out);
        if (t != null && t < promoteTier) {
          promoteTier = t;
          promoteCell = cell;
        }
      }
    }
    let place: { slot: number; cell: number } | null = null;
    let placeTier = 9;
    const n = state.n;
    const seenTile = new Set<string>();
    for (let slot = 0; slot < state.tray.length && placeTier > 0; slot++) {
      const tile = state.tray[slot];
      if (!tile || seenTile.has(tile)) continue;
      seenTile.add(tile);
      if (!bundle.byIngredient.has(tile)) continue;
      for (let cell = 0; cell < state.board.length; cell++) {
        if (state.board[cell] != null) continue;
        // A recipe needs ≥2 tiles edge-connected; an isolated cell can't fire.
        const r = Math.floor(cell / n);
        const c = cell % n;
        const hasNeighbour =
          (r > 0 && state.board[cell - n] != null) ||
          (r < n - 1 && state.board[cell + n] != null) ||
          (c > 0 && state.board[cell - 1] != null) ||
          (c < n - 1 && state.board[cell + 1] != null);
        if (!hasNeighbour) continue;
        const next = state.board.slice();
        next[cell] = tile;
        const m = matchAt(bundle, next, cell, tile, n);
        if (!m) continue;
        const t = targets.tier.get(m.recipe.out);
        if (t != null && t < placeTier) {
          placeTier = t;
          place = { slot, cell };
          if (t === 0) break;
        }
      }
    }

    // Promote wins ties against place (matches the previous policy).
    if (promoteCell >= 0 && promoteTier <= placeTier) {
      state = reduce(state, bundle, { type: "promote", cell: promoteCell }).state;
      resolveChoosing();
      stuckFor = 0;
      continue;
    }
    if (place) {
      state = reduce(state, bundle, { type: "place", ...place }).state;
      resolveChoosing();
      stuckFor = 0;
      continue;
    }

    const trayUseful = state.tray.some((t) => t != null && targets.useful.has(t));

    if (!trayUseful && swapsUsed < SIM_SWAP_BUDGET) {
      const before = trayKey(state.tray);
      state = reduce(state, bundle, { type: "swap" }).state;
      swapsUsed++;
      // Dealer re-dealt the same tray (tiny bag): nothing more to try.
      if (trayKey(state.tray) === before) return null;
      continue;
    }

    const boardFill = state.board.filter((c) => c != null).length;
    if (!trayUseful && clearsUsed < SIM_CLEAR_BUDGET && boardFill > state.board.length * 0.6) {
      const staleCell = findStaleCell(state, targets.useful);
      if (staleCell != null) {
        state = reduce(state, bundle, { type: "clear", cell: staleCell }).state;
        clearsUsed++;
        continue;
      }
    }

    const fallback = findAnyLegalPlace(state, targets.useful);
    if (!fallback) return null;
    const before = trayKey(state.tray);
    state = reduce(state, bundle, { type: "place", ...fallback }).state;
    resolveChoosing();
    if (trayKey(state.tray) === before) {
      if (++stuckFor > 3) return null;
    } else {
      stuckFor = 0;
    }
  }
  return state.manifestFound.length >= manifest.length ? turnBudget : null;
}

/** Per-sim helper budgets. Keep tight — the "player can replicate"
 *  guarantee holds only if a real daily grants at least this much. A
 *  Chapter-0 player starts with `swap:1, clear:1`, scaling up to
 *  `swap:5, clear:3` by late chapters. 5+3 is what a mid-run player
 *  has on hand. */
const SIM_SWAP_BUDGET = 5;
const SIM_CLEAR_BUDGET = 3;

function trayKey(tray: Array<string | null>): string {
  return tray.map((t) => t ?? "·").join("|");
}

/** A cell whose tile isn't useful for any current target, preferring
 *  tiles closest to crumbling. Null if every on-board tile is useful. */
function findStaleCell(state: GameState, useful: Set<string>): number | null {
  let bestIdx: number | null = null;
  let bestScore = -Infinity;
  for (let i = 0; i < state.board.length; i++) {
    const tile = state.board[i];
    if (tile == null || useful.has(tile)) continue;
    // `warn` is the locked countdown in a tile's final ticks (lower =
    // sooner); otherwise fall back to turns spent in place.
    const pressure = state.crumb[i]?.warn ?? -(state.crumb[i]?.n ?? 0);
    const score = 1000 - pressure;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/** Fallback placement used to cycle the tray. Prefers placing a useless
 *  tile, and prefers an empty cell with no occupied neighbours so junk
 *  doesn't wall in useful tiles. */
function findAnyLegalPlace(
  state: GameState,
  useful: Set<string>,
): { slot: number; cell: number } | null {
  let slot = -1;
  for (let s = 0; s < state.tray.length; s++) {
    const t = state.tray[s];
    if (t == null) continue;
    if (slot < 0) slot = s;
    if (!useful.has(t)) {
      slot = s;
      break;
    }
  }
  if (slot < 0) return null;
  const n = state.n;
  let firstEmpty = -1;
  for (let cell = 0; cell < state.board.length; cell++) {
    if (state.board[cell] != null) continue;
    if (firstEmpty < 0) firstEmpty = cell;
    const r = Math.floor(cell / n);
    const c = cell % n;
    const isolated =
      !(r > 0 && state.board[cell - n] != null) &&
      !(r < n - 1 && state.board[cell + n] != null) &&
      !(c > 0 && state.board[cell - 1] != null) &&
      !(c < n - 1 && state.board[cell + 1] != null);
    if (isolated) return { slot, cell };
  }
  return firstEmpty >= 0 ? { slot, cell: firstEmpty } : null;
}

/* ========================================================================
 * Per-item difficulty: solve rate over several seeds (T-0380)
 * ====================================================================== */

/** One item's measured difficulty. `solved` of `seeds` solo sims made
 *  the item within `DIFFICULTY_PROBE_BUDGET` turns; `turns` is the
 *  median turn count over the solved runs (null when none solved). */
export interface DifficultyEntry {
  solved: number;
  seeds: number;
  turns: number | null;
  /** Fingerprint of the recipes in this item's build chain when it was
   *  measured. An unchanged chain lets a later KB edit reuse the entry
   *  instead of re-simulating (incremental remeasure, T-0391). */
  chain?: string;
  /** Carried over from a measurement under different settings (or an
   *  unchanged-but-unremeasured item in a partial save). Usable for
   *  sampling, never reused as fresh by an incremental remeasure. */
  stale?: boolean;
}

/** outputId → measured difficulty. Items missing from the map are not
 *  outputs of the bundle. */
export type DifficultyMap = Map<string, DifficultyEntry>;

/** Seeds per item. More seeds = a less noisy rate, linearly more cost. */
export const DIFFICULTY_SEEDS = 6;
/** Misses in a row (with no win yet) after which an item is scored 0. */
export const DIFFICULTY_GIVE_UP = 4;
/** Turn cap per solo probe. */
export const DIFFICULTY_PROBE_BUDGET = 400;
/** Bump whenever the sim policy changes so cached maps are recomputed. */
export const SIM_VERSION = 2;

/** An item is eligible for generated manifests when the bot made it on
 *  at least one seed. */
export function isSolvable(e: DifficultyEntry | undefined): boolean {
  return !!e && e.solved > 0 && e.turns != null;
}

/** Expected turns to make an item, penalising unreliable ones: median
 *  solved turns ÷ solve rate. Null for unsolvable items. This is the one
 *  number the sampler sorts and bands on. */
export function effectiveTurns(e: DifficultyEntry | undefined): number | null {
  if (!isSolvable(e)) return null;
  return e!.turns! / (e!.solved / e!.seeds);
}

function hash64(src: string): string {
  // Two independent FNV passes → 64 bits; collisions aren't a concern
  // at this cardinality.
  return hashStr(src).toString(16).padStart(8, "0") + hashStr(`x${src}`).toString(16).padStart(8, "0");
}

function recipeSig(r: CombineRecipe): string {
  return `${r.out}<${[...r.all].sort().join("+")}@${r.band}`;
}

/** Fingerprint of everything about *how* difficulty is measured (engine
 *  and sim versions, probe settings). Entries measured under a different
 *  settings key are never reused. */
export function difficultySettingsKey(theme: ThemeKey): string {
  return hash64(
    [theme, `e${ENGINE_VERSION}`, `s${SIM_VERSION}`, `n${DIFFICULTY_SEEDS}`, `b${DIFFICULTY_PROBE_BUDGET}`, `g${DIFFICULTY_GIVE_UP}`].join("\n"),
  );
}

/** Stable key for "this bundle's difficulty": `<settings>.<bundle>`. The
 *  bundle part covers recipes (with bands), base and starters' source
 *  (the non-terminal set follows from the recipes). Any change makes the
 *  stored map stale; `computeDifficultyAsync` then reuses entries whose
 *  build chain didn't change. */
export function difficultyKey(bundle: ThemeBundle, theme: ThemeKey): string {
  const parts = bundle.recipes.map(recipeSig).sort();
  const src = [[...bundle.base].sort().join(","), ...parts].join("\n");
  return `${difficultySettingsKey(theme)}.${hash64(src)}`;
}

/** Fingerprint of the recipes in `id`'s build chain (every recipe that
 *  produces `id` or one of its precursors). */
export function chainKey(bundle: ThemeBundle, id: string): string {
  const chain = getPrecursors(bundle, id);
  const { byOutput } = simIndex(bundle);
  const sigs: string[] = [];
  for (const out of chain) for (const r of byOutput.get(out) ?? []) sigs.push(recipeSig(r));
  sigs.sort();
  return hash64(sigs.join("\n"));
}

/** Seed for probe `i`. Fixed so results are reproducible. */
function probeSeed(i: number): number {
  return hashStr(`difficulty-probe:${i}`);
}

/** Measure one item. Base ingredients are free; statically unreachable
 *  items are never probed. */
export function measureItem(
  bundle: ThemeBundle,
  theme: ThemeKey,
  id: string,
  seeds: number = DIFFICULTY_SEEDS,
): DifficultyEntry {
  if (bundle.base.includes(id)) return { solved: seeds, seeds, turns: 0 };
  if (!isReachable(id, bundle)) return { solved: 0, seeds, turns: null };
  const wins: number[] = [];
  for (let i = 0; i < seeds; i++) {
    // Hopeless items: stop after `DIFFICULTY_GIVE_UP` straight misses.
    // Failed probes run the full turn budget, so this is most of the
    // saving on deep items.
    if (wins.length === 0 && i >= DIFFICULTY_GIVE_UP) {
      return { solved: 0, seeds, turns: null };
    }
    const t = simulateReachable([id], bundle, theme, "difficulty-probe", DIFFICULTY_PROBE_BUDGET, {
      seed: probeSeed(i),
    });
    if (t != null) wins.push(t);
  }
  return { solved: wins.length, seeds, turns: wins.length ? median(wins) : null };
}

/** Synchronous difficulty for every output in the bundle. Used by tests
 *  and scripts; the server uses `computeDifficultyAsync` (yields between
 *  sims) via `ensureDifficulty` in difficulty-db.ts. Cached per bundle
 *  reference. */
const syncCache = new WeakMap<ThemeBundle, DifficultyMap>();
export function computeDifficulty(
  bundle: ThemeBundle,
  theme: ThemeKey,
  ids?: Iterable<string>,
): DifficultyMap {
  const cached = ids ? null : syncCache.get(bundle);
  if (cached) return cached;
  const map: DifficultyMap = new Map();
  for (const id of ids ?? bundle.outputs) map.set(id, measureItem(bundle, theme, id));
  if (!ids) syncCache.set(bundle, map);
  return map;
}

/** Async variant: yields to the event loop after every item so a long
 *  compute doesn't stall other requests on the single instance.
 *  `onProgress(done, total)` fires after each item. */
export async function computeDifficultyAsync(
  bundle: ThemeBundle,
  theme: ThemeKey,
  onProgress?: (done: number, total: number) => void,
  /** Entries from the previous map, measured under the same settings key.
   *  Items whose build-chain fingerprint is unchanged reuse their entry
   *  (incremental remeasure). The reuse ignores small knock-on effects of
   *  edits elsewhere (the dealer and starter pool are theme-wide); every
   *  scheduled day is still verified on its real seed. */
  previous?: DifficultyMap,
  opts: {
    /** Stop (returning `complete: false`) once Date.now() passes this. */
    deadline?: number;
    /** Called every `checkpointEvery` newly measured items with the map
     *  so far, so a long compute can save progress. */
    onCheckpoint?: (map: DifficultyMap) => Promise<void>;
    checkpointEvery?: number;
  } = {},
): Promise<{ map: DifficultyMap; reused: number; measured: number; complete: boolean }> {
  const ids = [...bundle.outputs];
  const map: DifficultyMap = new Map();
  const tick = () => new Promise((r) => setImmediate(r));
  let reused = 0;
  let measured = 0;
  const every = opts.checkpointEvery ?? 25;
  for (let i = 0; i < ids.length; i++) {
    if (opts.deadline != null && Date.now() > opts.deadline) {
      return { map, reused, measured, complete: false };
    }
    const id = ids[i];
    const chain = chainKey(bundle, id);
    const prev = previous?.get(id);
    if (prev && prev.chain === chain && !prev.stale) {
      map.set(id, prev);
      reused++;
      onProgress?.(i + 1, ids.length);
      continue;
    }
    measured++;
    // Same logic as `measureItem`, yielding after every sim (a failed
    // probe can take ~0.5 s) so no single chunk holds the event loop.
    const seeds = DIFFICULTY_SEEDS;
    let entry: DifficultyEntry;
    if (bundle.base.includes(id)) entry = { solved: seeds, seeds, turns: 0 };
    else if (!isReachable(id, bundle)) entry = { solved: 0, seeds, turns: null };
    else {
      const wins: number[] = [];
      let k = 0;
      for (; k < seeds; k++) {
        if (wins.length === 0 && k >= DIFFICULTY_GIVE_UP) break;
        const t = simulateReachable([id], bundle, theme, "difficulty-probe", DIFFICULTY_PROBE_BUDGET, {
          seed: probeSeed(k),
        });
        if (t != null) wins.push(t);
        await tick();
      }
      entry = { solved: wins.length, seeds, turns: wins.length ? median(wins) : null };
    }
    map.set(id, { ...entry, chain });
    onProgress?.(i + 1, ids.length);
    if (opts.onCheckpoint && measured % every === 0) await opts.onCheckpoint(map);
  }
  return { map, reused, measured, complete: true };
}

/** Pool health summary for admin diagnostics. */
export interface PoolStats {
  total: number;
  reachable: number;
  solvable: number;
  unsolvable: number;
  unsolvableIds: string[];
  medianDifficulty: number;
  difficultyBuckets: Array<{ range: string; count: number }>;
  /** Eligible items in the core (easier) and bonus (harder) bands. */
  coreBand: number;
  bonusBand: number;
}

export function poolStats(pool: string[], difficulty: DifficultyMap): PoolStats {
  let reachable = 0;
  const eff: number[] = [];
  const unsolvableIds: string[] = [];
  for (const id of pool) {
    const d = difficulty.get(id);
    if (!d) continue;
    reachable++;
    const e = effectiveTurns(d);
    if (e == null) unsolvableIds.push(id);
    else eff.push(e);
  }
  const bands = splitBands(pool, difficulty);
  return {
    total: pool.length,
    reachable,
    solvable: eff.length,
    unsolvable: unsolvableIds.length,
    unsolvableIds,
    medianDifficulty: Math.round(median(eff)),
    difficultyBuckets: bucketise(eff, [50, 100, 200, 400]),
    coreBand: bands.core.length,
    bonusBand: bands.bonus.length,
  };
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const sorted = xs.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function bucketise(xs: number[], edges: number[]): Array<{ range: string; count: number }> {
  const buckets = edges.map((_, i) => ({
    range: i === 0 ? `0-${edges[0]}` : `${edges[i - 1] + 1}-${edges[i]}`,
    count: 0,
  }));
  buckets.push({ range: `${edges[edges.length - 1] + 1}+`, count: 0 });
  for (const x of xs) {
    let placed = false;
    for (let i = 0; i < edges.length; i++) {
      if (x <= edges[i]) {
        buckets[i].count++;
        placed = true;
        break;
      }
    }
    if (!placed) buckets[buckets.length - 1].count++;
  }
  return buckets;
}

/* ========================================================================
 * Difficulty bands (T-0383)
 * ====================================================================== */

/** Share of the eligible pool (hardest first) that forms the bonus band.
 *  The rest is the core band. */
export const BONUS_BAND_SHARE = 0.4;

/** Split a pool's eligible items into a core band (easier) and a bonus
 *  band (harder) by `effectiveTurns`. Unsolvable items are in neither.
 *  Both lists are returned in id order. */
export function splitBands(
  pool: string[],
  difficulty: DifficultyMap,
): { core: string[]; bonus: string[] } {
  const rows: Array<{ id: string; e: number }> = [];
  for (const id of pool) {
    const e = effectiveTurns(difficulty.get(id));
    if (e != null) rows.push({ id, e });
  }
  rows.sort((a, b) => a.e - b.e || a.id.localeCompare(b.id));
  const cut = Math.round(rows.length * (1 - BONUS_BAND_SHARE));
  const core = rows.slice(0, cut).map((r) => r.id).sort();
  const bonus = rows.slice(cut).map((r) => r.id).sort();
  return { core, bonus };
}

/* ========================================================================
 * Manifest builder
 * ====================================================================== */

export class UnreachablePin extends Error {
  constructor(public readonly pin: string) {
    super(`manifest pin "${pin}" is unreachable from the daily bundle`);
    this.name = "UnreachablePin";
  }
}

export class UnreachableManifest extends Error {
  constructor(
    public readonly manifest: string[],
    public readonly day: string,
    public readonly breakers?: Array<{ id: string; solveRate: number | null }>,
  ) {
    super(
      manifest.length
        ? `manifest for ${day} failed the solver after retries (${manifest.join(", ")})`
        : `not enough solvable items in the pool to build a manifest for ${day}`,
    );
    this.name = "UnreachableManifest";
  }
}

/** Resample attempts before giving up on a day. */
const MANIFEST_RESAMPLE_ATTEMPTS = 6;

/** Core-band size at or above which the cluster sampler is used. Below
 *  it, clusters can't form at `MIN_SEED_DISTANCE`, so the flat sampler
 *  runs instead. */
export const CLUSTER_SAMPLER_MIN_POOL = 20;

export type ManifestConfig = NonNullable<DailyConfig["manifest"]>;

export interface ManifestBuildInput {
  bundle: ThemeBundle;
  theme: ThemeKey;
  config: ManifestConfig;
  /** The calendar day. Drives the player's board seed (`dailySeed(day)`),
   *  which the verification sim replays. */
  day: string;
  /** Reroll salt. Changes which items are sampled; never the seed the
   *  sim verifies against. */
  salt?: number | null;
  /** Pool member ids (already intersected with bundle outputs). */
  pool: string[];
  /** outputId → days since last served (core or bonus). */
  rotation: Map<string, number>;
  difficulty: DifficultyMap;
}

export interface ManifestBuild {
  /** Core items. Finding all of them wins the daily. Pins first. */
  manifest: string[];
  /** Bonus items. Optional; each one found adds score. */
  bonus: string[];
  /** Turns the verification sim took to make every core item. */
  turnsToSolve: number;
  sampler: "cluster" | "flat";
  clusters: Array<{ seed: string; members: string[] }> | null;
  /** Set when the configured core size couldn't be verified and a
   *  smaller core was used instead. */
  reducedFrom?: number;
}

/** Outputs made only by an endgame-sized recipe (over 7 parts, T-0736).
 *  They are completionist tiles for endless play, so generated daily lists
 *  leave them out; an admin can still pin one. */
export function endgameOnlyOutputs(bundle: ThemeBundle): Set<string> {
  const small = new Set<string>();
  const big = new Set<string>();
  for (const r of bundle.recipes) (isEndgameSize(r.all.length) ? big : small).add(r.out);
  for (const id of small) big.delete(id);
  return big;
}

/** Validate pins, then filter the pool into the sampler's core and bonus
 *  bands (pins removed from both, endgame-only items left out). Shared by
 *  the schedule builder, the per-day edit route and the preview. */
export function prepareManifestPool(args: {
  bundle: ThemeBundle;
  config: ManifestConfig;
  pool: string[];
  difficulty: DifficultyMap;
}): { core: string[]; bonus: string[] } {
  const { bundle, config, pool, difficulty } = args;
  const pins = config.pins ?? [];
  for (const p of pins) if (!isReachable(p, bundle)) throw new UnreachablePin(p);
  const pinSet = new Set(pins);
  const endgame = endgameOnlyOutputs(bundle);
  const bands = splitBands(
    pool.filter((id) => !pinSet.has(id) && !endgame.has(id) && isReachable(id, bundle)),
    difficulty,
  );
  return bands;
}

/** Turn budget for verifying a core manifest of `size` items. */
export function manifestTurnBudget(size: number, core: string[], difficulty: DifficultyMap): number {
  const turns: number[] = [];
  for (const id of core) {
    const t = difficulty.get(id)?.turns;
    if (typeof t === "number") turns.push(t);
  }
  return Math.max(320, Math.round(size * (turns.length ? median(turns) : 20) * 2));
}

/** Build one day's core + bonus lists.
 *
 *  Core: pins first, then picks from the core band, ranked by rotation
 *  (never served, then stalest) with a seeded shuffle within ties. On
 *  core bands ≥ `CLUSTER_SAMPLER_MIN_POOL`, picks come as clusters of
 *  items that share precursors so the run reads as a few themes rather
 *  than unrelated items. The core is verified by the sim on the player's
 *  real seed and partner bias; on failure each pick is probed alone on
 *  that seed, failures are excluded and the core is resampled.
 *
 *  Bonus: `config.bonusSize` picks from the bonus band (harder items),
 *  rotation-ranked. Not jointly verified (bonus is optional), but each
 *  item solved on at least one seed during the difficulty pass. */
export function buildManifest(input: ManifestBuildInput): ManifestBuild {
  const size = input.config.size ?? DEFAULT_MANIFEST_SIZE;
  const floor = Math.max(1, Math.ceil(size * MIN_CORE_SHARE), (input.config.pins ?? []).length);
  let lastErr: unknown = null;
  // Joint verification gets harder with core size. Rather than leave a
  // hole in the schedule, retry with a smaller core down to `floor`.
  for (let n = size; n >= floor; n--) {
    try {
      const build = buildManifestAtSize({ ...input, config: { ...input.config, size: n } });
      return n < size ? { ...build, reducedFrom: size } : build;
    } catch (err) {
      if (err instanceof UnreachablePin) throw err;
      if (!(err instanceof UnreachableManifest)) throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}

/** Smallest core (as a share of the configured size) `buildManifest`
 *  falls back to before giving up on a day. */
export const MIN_CORE_SHARE = 0.6;

function buildManifestAtSize(input: ManifestBuildInput): ManifestBuild {
  const { bundle, theme, config, day, rotation, difficulty } = input;
  const size = config.size ?? DEFAULT_MANIFEST_SIZE;
  const bonusSize = config.bonusSize ?? 0;
  const pins = (config.pins ?? []).slice(0, size);
  const picksNeeded = size - pins.length;
  const salt = input.salt ?? 0;
  const bands = prepareManifestPool({ bundle, config, pool: input.pool, difficulty });
  if (bands.core.length < picksNeeded) {
    throw new UnreachableManifest([], day);
  }
  const turnBudget = manifestTurnBudget(size, bands.core, difficulty);
  const useCluster = bands.core.length >= CLUSTER_SAMPLER_MIN_POOL;
  const simOpts: SimOptions = { partnerBias: config.partnerBias ?? 0 };

  const badOnDay = new Set<string>();
  let lastPicks: string[] = pins.slice();
  let core: { picks: string[]; clusters: ManifestBuild["clusters"]; turns: number } | null = null;

  for (let attempt = 0; attempt < MANIFEST_RESAMPLE_ATTEMPTS && !core; attempt++) {
    const rand = mulberry32(hashStr(`manifest:${day}:${salt}:${attempt}`));
    const ranked = rankByStaleness(bands.core, rotation, badOnDay, rand);
    if (ranked.length < picksNeeded) break;
    let generated: string[];
    let clusters: ManifestBuild["clusters"] = null;
    if (useCluster && picksNeeded > 0) {
      clusters = sampleClusters(bundle, ranked, bands.core, picksNeeded, badOnDay, rand);
      if (!clusters) continue;
      generated = clusters.flatMap((c) => c.members);
    } else {
      generated = ranked.slice(0, picksNeeded);
    }
    const picks = [...pins, ...generated];
    lastPicks = picks;
    const turns = simulateReachable(picks, bundle, theme, day, turnBudget, simOpts);
    if (turns != null) {
      core = { picks, clusters, turns };
      break;
    }
    for (const id of generated) {
      if (badOnDay.has(id)) continue;
      const solo = simulateReachable([id], bundle, theme, day, DIFFICULTY_PROBE_BUDGET, simOpts);
      if (solo == null) badOnDay.add(id);
    }
  }

  if (!core) {
    const breakers = lastPicks.map((id) => {
      const d = difficulty.get(id);
      return {
        id,
        solveRate: badOnDay.has(id) || !d ? null : d.solved / d.seeds,
      };
    });
    throw new UnreachableManifest(lastPicks, day, breakers);
  }

  // Bonus: hardest band, rotation-ranked, independent RNG stream.
  const bonusRand = mulberry32(hashStr(`bonus:${day}:${salt}`));
  const taken = new Set(core.picks);
  const bonus = rankByStaleness(bands.bonus, rotation, new Set(), bonusRand)
    .filter((id) => !taken.has(id))
    .slice(0, bonusSize);

  return {
    manifest: core.picks,
    bonus,
    turnsToSolve: core.turns,
    sampler: useCluster ? "cluster" : "flat",
    clusters: core.clusters,
  };
}

/* ========================================================================
 * Cluster sampling (T-0251)
 * ====================================================================== */

/** Transitive precursor set for an output — every output on any recipe
 *  path from base ingredients up to `id`, including `id` itself. Base
 *  ingredients are excluded (the dealer provides them freely). */
function precursorSet(bundle: ThemeBundle, id: string): Set<string> {
  const { byOutput } = simIndex(bundle);
  const out = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const t = stack.pop()!;
    if (out.has(t)) continue;
    if (!bundle.outputs.has(t)) continue;
    out.add(t);
    for (const r of byOutput.get(t) ?? []) {
      for (const p of r.all) {
        if (!out.has(p) && bundle.outputs.has(p)) stack.push(p);
      }
    }
  }
  return out;
}

const precursorCache = new WeakMap<ThemeBundle, Map<string, Set<string>>>();

function getPrecursors(bundle: ThemeBundle, id: string): Set<string> {
  let perBundle = precursorCache.get(bundle);
  if (!perBundle) {
    perBundle = new Map();
    precursorCache.set(bundle, perBundle);
  }
  const hit = perBundle.get(id);
  if (hit) return hit;
  const s = precursorSet(bundle, id);
  perBundle.set(id, s);
  return s;
}

/** Jaccard overlap between two items' precursor sets. 1.0 = identical
 *  build chains; 0.0 = no shared precursors. */
export function precursorOverlap(bundle: ThemeBundle, a: string, b: string): number {
  if (a === b) return 1;
  const sa = getPrecursors(bundle, a);
  const sb = getPrecursors(bundle, b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  const small = sa.size < sb.size ? sa : sb;
  const big = small === sa ? sb : sa;
  for (const x of small) if (big.has(x)) inter++;
  const union = sa.size + sb.size - inter;
  return union === 0 ? 0 : inter / union;
}

/** 1 − overlap. */
export function precursorDistance(bundle: ThemeBundle, a: string, b: string): number {
  return 1 - precursorOverlap(bundle, a, b);
}

/** Items in the pool ranked by overlap with `seed` (seed excluded). */
export function kNeighbourhood(
  bundle: ThemeBundle,
  seed: string,
  pool: string[],
): Array<{ id: string; overlap: number }> {
  const out: Array<{ id: string; overlap: number }> = [];
  for (const id of pool) {
    if (id === seed) continue;
    out.push({ id, overlap: precursorOverlap(bundle, seed, id) });
  }
  out.sort((a, b) => b.overlap - a.overlap || a.id.localeCompare(b.id));
  return out;
}

/** Seeds must share < 40% of their precursor chain. */
export const MIN_SEED_DISTANCE = 0.6;
/** Members must share ≥ 35% of their chain with their seed. */
const MAX_INTRA_CLUSTER_DISTANCE = 0.65;
/** Served items' staleness is capped so long-unserved items don't
 *  dominate forever once the never-served tier empties. */
const FRESHNESS_CAP_DAYS = 30;

/** Rank by rotation: never served first, then stalest (capped), with a
 *  seeded shuffle inside each tier so attempts and days differ.
 *  Excludes `exclude`. */
function rankByStaleness(
  pool: string[],
  rotation: Map<string, number>,
  exclude: Set<string>,
  rand: () => number,
): string[] {
  const tiers = new Map<number, string[]>();
  for (const id of pool) {
    if (exclude.has(id)) continue;
    const r = rotation.get(id);
    const key = r == null ? Infinity : Math.min(r, FRESHNESS_CAP_DAYS);
    let l = tiers.get(key);
    if (!l) tiers.set(key, (l = []));
    l.push(id);
  }
  const out: string[] = [];
  for (const key of [...tiers.keys()].sort((a, b) => b - a)) {
    const l = tiers.get(key)!;
    for (let i = l.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [l[i], l[j]] = [l[j], l[i]];
    }
    out.push(...l);
  }
  return out;
}

/** Pick `picksNeeded` items as `m = floor(sqrt(n))` clusters: seeds come
 *  from the front of the rotation ranking at ≥ `MIN_SEED_DISTANCE` from
 *  each other; members are the seed's closest neighbours in the core
 *  band. Returns null when the clusters can't be filled. */
function sampleClusters(
  bundle: ThemeBundle,
  ranked: string[],
  band: string[],
  picksNeeded: number,
  exclude: Set<string>,
  rand: () => number,
): Array<{ seed: string; members: string[] }> | null {
  const m = Math.max(1, Math.floor(Math.sqrt(picksNeeded)));
  // Seeds from the freshest quarter of the ranking (at least 2m
  // candidates) so rotation still drives what appears.
  const window = ranked.slice(0, Math.max(2 * m, Math.ceil(ranked.length / 4)));
  const seeds: string[] = [];
  for (const id of window) {
    if (seeds.length >= m) break;
    if (seeds.every((s) => precursorDistance(bundle, s, id) >= MIN_SEED_DISTANCE)) seeds.push(id);
  }
  if (seeds.length === 0) return null;
  const sizes = partitionSizes(picksNeeded, seeds.length);
  const chosen = new Set<string>(seeds);
  const clusters: Array<{ seed: string; members: string[] }> = [];
  for (let i = 0; i < seeds.length; i++) {
    const members = [seeds[i]];
    // Shuffle equal-overlap neighbours via the jitter below so the same
    // seed doesn't always pull the same partners.
    const neighbours = kNeighbourhood(bundle, seeds[i], band)
      .map((n) => ({ ...n, j: n.overlap + rand() * 0.05 }))
      .sort((a, b) => b.j - a.j);
    for (const n of neighbours) {
      if (members.length >= sizes[i]) break;
      if (chosen.has(n.id) || exclude.has(n.id)) continue;
      if (1 - n.overlap > MAX_INTRA_CLUSTER_DISTANCE) continue;
      if (members.some((x) => precursorOverlap(bundle, x, n.id) > 0.95)) continue;
      members.push(n.id);
      chosen.add(n.id);
    }
    if (members.length < sizes[i]) return null;
    clusters.push({ seed: seeds[i], members });
  }
  return clusters;
}

/** Split `n` picks across `k` clusters as evenly as possible. */
function partitionSizes(n: number, k: number): number[] {
  const base = Math.floor(n / k);
  const extra = n - base * k;
  const out: number[] = [];
  for (let i = 0; i < k; i++) out.push(base + (i < extra ? 1 : 0));
  return out;
}

/* ========================================================================
 * Pool resolver (combine_themes membership)
 * ====================================================================== */

/** Members of the pool that are outputs of the bundle, sorted. */
export function resolveManifestPool(
  poolMemberIds: Iterable<string>,
  bundle: ThemeBundle,
): string[] {
  const out: string[] = [];
  for (const id of poolMemberIds) {
    if (bundle.outputs.has(id)) out.push(id);
  }
  out.sort();
  return out;
}

/** Every reachable output id in the bundle, sorted. */
export function reachableOutputs(bundle: ThemeBundle): string[] {
  const s = reachableSet(bundle);
  return [...bundle.outputs].filter((id) => s.has(id)).sort();
}
