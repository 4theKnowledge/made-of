/**
 * Grow a group of edge-connected tiles until it holds exactly one recipe's
 * ingredients, and tell callers which recipe matched (if any).
 *
 * Any shape counts: a line, an L, a 3×3, a zig-zag — the only rule is that
 * every tile in the group touches another tile in the group. Tiles out of
 * contact break the group.
 */

import type { ThemeBundle } from "./types";
import type { CombineRecipe } from "@made-of/core/combine/types";

/** A board is a flat array of cell contents. `null` is empty. Each entry
 *  is the item id (slug) of the tile at that cell. */
export type Board = Array<string | null>;

/** The four edge-adjacent cell indices (no diagonals), bounded by the
 *  board size. */
export function edgeNeighbours(i: number, size: number): number[] {
  const r = Math.floor(i / size);
  const c = i % size;
  const out: number[] = [];
  if (r > 0) out.push(i - size);
  if (r < size - 1) out.push(i + size);
  if (c > 0) out.push(i - 1);
  if (c < size - 1) out.push(i + 1);
  return out;
}

/**
 * Grow a group out from `cells` (a prefix of the group) until it holds
 * exactly what's in `need`. Depth-first with backtracking: for each
 * neighbour whose item is still needed, recurse with that cell added and
 * that need removed. Returns the full cell list on success, or null.
 */
export function grow(
  board: Board,
  cells: number[],
  need: string[],
  size: number,
): number[] | null {
  if (need.length === 0) return cells;
  const tried = new Set<number>();
  for (const c of cells) {
    for (const n of edgeNeighbours(c, size)) {
      if (cells.includes(n) || tried.has(n)) continue;
      tried.add(n);
      const v = board[n];
      if (!v) continue;
      const idx = need.indexOf(v);
      if (idx < 0) continue;
      const rest = need.slice(0, idx).concat(need.slice(idx + 1));
      const got = grow(board, [...cells, n], rest, size);
      if (got) return got;
    }
  }
  return null;
}

export interface MatchResult {
  recipe: CombineRecipe;
  /** All cells that make up the group (the seed cell plus the grown ones). */
  cells: number[];
}

/**
 * What happens if item `x` sat at cell `i`? Prefers bigger recipes
 * (byIngredient is already sorted biggest-first). Returns the matching
 * recipe plus the full cell list, or null.
 */
export function matchAt(
  bundle: ThemeBundle,
  board: Board,
  i: number,
  x: string,
  size: number,
): MatchResult | null {
  const rs = bundle.byIngredient.get(x);
  if (!rs) return null;
  // Pure prefilters (T-0380): only visit recipes that include a tile
  // sitting next to `i` (plus `[x, x…]` recipes, which need nothing
  // else), in their original biggest-first order, and skip any whose
  // remaining tiles aren't on the board in sufficient count. Results are
  // identical to scanning every recipe — `grow` could never satisfy the
  // skipped ones — this just avoids proving each miss.
  const xi = partnerIndex(rs, x);
  let cand: number[] | null = xi.selfOnly.length ? xi.selfOnly.slice() : null;
  const seenNb: string[] = [];
  for (const c of edgeNeighbours(i, size)) {
    const v = board[c];
    if (!v || v === x || seenNb.includes(v)) continue;
    seenNb.push(v);
    const l = xi.byPartner.get(v);
    if (!l) continue;
    if (!cand) cand = l.slice();
    else for (const k of l) cand.push(k);
  }
  if (!cand) return null;
  if (seenNb.length > 1 || xi.selfOnly.length) {
    cand = [...new Set(cand)].sort((a, b) => a - b);
  }
  for (const k of cand) {
    const r = rs[k];
    const need = needFor(r, x);
    if (need.length > 0 && !onBoard(need, board, i)) continue;
    const got = grow(board, [i], need, size);
    if (got) return { recipe: r, cells: got };
  }
  return null;
}

interface PartnerIndex {
  /** partner id → ascending indices into the recipe list. */
  byPartner: Map<string, number[]>;
  /** Indices of recipes made only of `x` (≥2 copies). */
  selfOnly: number[];
}

const partnerCache = new WeakMap<CombineRecipe[], Map<string, PartnerIndex>>();

/** Index one tile's recipe list (`bundle.byIngredient.get(x)`) by the
 *  other ingredients. 1-input recipes are excluded: they never fire on
 *  placement (they're `promote`-only). */
function partnerIndex(rs: CombineRecipe[], x: string): PartnerIndex {
  let perList = partnerCache.get(rs);
  if (!perList) partnerCache.set(rs, (perList = new Map()));
  const hit = perList.get(x);
  if (hit) return hit;
  const byPartner = new Map<string, number[]>();
  const selfOnly: number[] = [];
  rs.forEach((r, k) => {
    if (r.all.length < 2) return;
    const others = new Set(r.all.filter((y) => y !== x));
    if (others.size === 0) {
      selfOnly.push(k);
      return;
    }
    for (const y of others) {
      let l = byPartner.get(y);
      if (!l) byPartner.set(y, (l = []));
      l.push(k);
    }
  });
  const idx = { byPartner, selfOnly };
  perList.set(x, idx);
  return idx;
}

/** Ids of tiles edge-adjacent to at least one empty cell. */
export function tilesAdjacentToEmpty(board: Board, size: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < board.length; i++) {
    if (board[i]) continue;
    for (const c of edgeNeighbours(i, size)) {
      const v = board[c];
      if (v) out.add(v);
    }
  }
  return out;
}

/** Necessary condition for `matchAt(bundle, board, i, x, size)` to hit
 *  on some empty cell `i`: `x` has a `[x, x…]` recipe, or some partner
 *  of `x` is in `adjacent` (from `tilesAdjacentToEmpty`). */
export function couldMatchNear(bundle: ThemeBundle, x: string, adjacent: Set<string>): boolean {
  const rs = bundle.byIngredient.get(x);
  if (!rs) return false;
  const xi = partnerIndex(rs, x);
  if (xi.selfOnly.length) return true;
  for (const id of adjacent) {
    if (id !== x && xi.byPartner.has(id)) return true;
  }
  return false;
}

const needCache = new WeakMap<CombineRecipe, Map<string, string[]>>();

/** `r.all` minus every copy of `x` (what `grow` must find around the
 *  placed tile). Cached per recipe object; callers must not mutate. */
function needFor(r: CombineRecipe, x: string): string[] {
  let m = needCache.get(r);
  if (!m) needCache.set(r, (m = new Map()));
  let need = m.get(x);
  if (!need) m.set(x, (need = r.all.filter((y) => y !== x)));
  return need;
}


/** Does `board` (ignoring cell `skip`) hold every tile in `need`, with
 *  multiplicity? Allocation-free; `need` is tiny. */
function onBoard(need: string[], board: Board, skip: number): boolean {
  for (let k = 0; k < need.length; k++) {
    const y = need[k];
    // Only count each distinct id once (at its first occurrence).
    if (need.indexOf(y) !== k) continue;
    let want = 0;
    for (const z of need) if (z === y) want++;
    let have = 0;
    for (let c = 0; c < board.length && have < want; c++) {
      if (c !== skip && board[c] === y) have++;
    }
    if (have < want) return false;
  }
  return true;
}

/** Deduping key for a recipe's ingredient set — recipes whose ingredient
 *  multiset is identical share a key, so `alternatives()` already handles
 *  output disambiguation. The decision dialog cares about *ingredient-set*
 *  distinctness, so this is what we group by. */
function ingredientSetKey(r: CombineRecipe): string {
  return [...r.all].sort().join("");
}

/**
 * Like `matchAt` but returns every distinct-ingredient-set recipe that
 * would fire if `x` sat at cell `i`. The returned list has at most one
 * entry per ingredient set (`alternatives()` is still the right call for
 * same-ingredient output variants). T-0270.
 */
export function allMatchesAt(
  bundle: ThemeBundle,
  board: Board,
  i: number,
  x: string,
  size: number,
): MatchResult[] {
  const rs = bundle.byIngredient.get(x);
  if (!rs) return [];
  const seen = new Set<string>();
  const out: MatchResult[] = [];
  for (const r of rs) {
    if (r.all.length < 2) continue;
    const key = ingredientSetKey(r);
    if (seen.has(key)) continue;
    const need = r.all.filter((y) => y !== x);
    const got = grow(board, [i], need, size);
    if (got) {
      seen.add(key);
      out.push({ recipe: r, cells: got });
    }
  }
  return out;
}

/**
 * What happens if item `x` is dropped on top of cell `j` which already
 * holds item `y`? Both are consumed. Returns the matching recipe + full
 * group of cells involved (including j).
 */
export function matchOn(
  bundle: ThemeBundle,
  board: Board,
  j: number,
  x: string,
  size: number,
): MatchResult | null {
  const y = board[j];
  if (!y || x === y) return null;
  const rs = bundle.byIngredient.get(x);
  if (!rs) return null;
  for (const r of rs) {
    // 1-input recipes don't participate in drop-on-top — they only fire
    // through the explicit `promote` action (see matchAt note).
    if (r.all.length < 2) continue;
    if (!r.all.includes(y)) continue;
    const need = r.all.filter((z) => z !== x && z !== y);
    const got = grow(board, [j], need, size);
    if (got) return { recipe: r, cells: got };
  }
  return null;
}

/** Like `matchOn` but returns every distinct-ingredient-set recipe that
 *  would fire. See `allMatchesAt` for the ingredient-set grouping rule.
 *  T-0270. */
export function allMatchesOn(
  bundle: ThemeBundle,
  board: Board,
  j: number,
  x: string,
  size: number,
): MatchResult[] {
  const y = board[j];
  if (!y || x === y) return [];
  const rs = bundle.byIngredient.get(x);
  if (!rs) return [];
  const seen = new Set<string>();
  const out: MatchResult[] = [];
  for (const r of rs) {
    if (r.all.length < 2) continue;
    if (!r.all.includes(y)) continue;
    const key = ingredientSetKey(r);
    if (seen.has(key)) continue;
    const need = r.all.filter((z) => z !== x && z !== y);
    const got = grow(board, [j], need, size);
    if (got) {
      seen.add(key);
      out.push({ recipe: r, cells: got });
    }
  }
  return out;
}

/** Is there a tile in the tray that combines on *some* empty square (or on
 *  top of an existing tile) right now? */
export function playsInOne(
  bundle: ThemeBundle,
  board: Board,
  tray: Array<string | null>,
  size: number,
): boolean {
  for (const t of tray) {
    if (t == null) continue;
    for (let i = 0; i < board.length; i++) {
      if (board[i]) {
        if (matchOn(bundle, board, i, t, size)) return true;
      } else {
        if (matchAt(bundle, board, i, t, size)) return true;
      }
    }
  }
  return false;
}

/** Is there a pair of distinct tray tiles where placing the first on some
 *  empty cell lets the second combine on an adjacent empty cell? */
export function playsInTwo(
  bundle: ThemeBundle,
  board: Board,
  tray: Array<string | null>,
  size: number,
): boolean {
  for (let a = 0; a < tray.length; a++) {
    for (let b = 0; b < tray.length; b++) {
      if (a === b) continue;
      const ta = tray[a];
      const tb = tray[b];
      if (ta == null || tb == null) continue;
      for (let i = 0; i < board.length; i++) {
        if (board[i]) continue;
        const b2 = board.slice();
        b2[i] = ta;
        for (const j of edgeNeighbours(i, size)) {
          if (b2[j]) continue;
          if (matchAt(bundle, b2, j, tb, size)) return true;
        }
      }
    }
  }
  return false;
}
