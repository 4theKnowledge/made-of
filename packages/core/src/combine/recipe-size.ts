/**
 * How big a Combine recipe may be (T-0736).
 *
 * A recipe fires when all its parts sit on the board as one connected group
 * of tiles. Up to MAX_INGREDIENT_PARTS parts, any recipe plays. A bigger
 * recipe is an endgame tile: it plays only when its output is an end
 * product in the theme, so nothing else waits behind a near-impossible
 * make. A bigger recipe whose output another recipe uses is dropped, and
 * the theme validator and KB audits report it (it would otherwise be dealt
 * as a raw tile that can never be made, as finished wafer was in T-0733).
 *
 * The only hard ceiling is the board: a group can't hold more tiles than
 * there are cells. Games always use the engine's default 6x6 board;
 * recipe-size.test.ts checks BOARD_CELLS against it.
 *
 * Pure and platform-free: shared by the bundle builder (src/combine/data.ts)
 * and the theme validator (theme-validator.ts) so the two can't drift.
 */

/** Largest recipe whose output may be an ingredient of another recipe. */
export const MAX_INGREDIENT_PARTS = 7;

/** Cells on the board (6x6). No group, so no recipe, can be bigger. */
export const BOARD_CELLS = 36;

/** True when a recipe of `parts` parts is endgame-sized: it can only play
 *  as the recipe of an end product. */
export function isEndgameSize(parts: number): boolean {
  return parts > MAX_INGREDIENT_PARTS;
}

/**
 * Split a theme's recipes into those Combine plays and the endgame-sized
 * ones it can't, because their output is an ingredient of another recipe
 * in the same set. Order is kept. One pass over the whole set: whether an
 * item is an ingredient is judged on every recipe given, so a dropped
 * recipe's parts still count as ingredients (conservative, and stable
 * whatever the order).
 */
export function dropOversizedIngredients<R>(
  recipes: readonly R[],
  outOf: (r: R) => string,
  partsOf: (r: R) => readonly string[],
): { kept: R[]; dropped: R[] } {
  const ingredients = new Set<string>();
  for (const r of recipes) for (const p of partsOf(r)) ingredients.add(p);
  const kept: R[] = [];
  const dropped: R[] = [];
  for (const r of recipes) {
    if (isEndgameSize(partsOf(r).length) && ingredients.has(outOf(r))) dropped.push(r);
    else kept.push(r);
  }
  return { kept, dropped };
}
