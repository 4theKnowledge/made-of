/**
 * Shared recipe-parts rules for Combine.
 *
 * Both the runtime bundle builder (src/combine/data.ts) and the admin theme
 * validator (packages/core/src/combine/theme-validator.ts) need to agree on
 * what counts as a Combine recipe and which parts it consumes. This module
 * centralises those rules so the two can't drift.
 *
 * Rules:
 *  - Combinable link types: `f`, `w`, `n`, `e` (the four recipe-scoped
 *    types). Players place all of them together on the board.
 *  - A recipe's output cannot be one of its own parts. Self-refs are
 *    dropped from the parts list (`hadSelfRef` is set for callers that
 *    want to reject the collapsed recipe).
 *  - A playable recipe has 1 to BOARD_CELLS unique parts, none equal to
 *    the output, and is not a self-ref that collapsed to <2 parts.
 *  - Size against role (T-0736): a recipe over MAX_INGREDIENT_PARTS (7)
 *    plays only when its output is an end product in the theme. That
 *    needs the whole theme's recipe set, so it lives in
 *    `@made-of/core/combine/recipe-size` (`dropOversizedIngredients`),
 *    applied after this per-recipe check.
 */

import { BOARD_CELLS } from "@made-of/core/combine/recipe-size";

export {
  BOARD_CELLS,
  MAX_INGREDIENT_PARTS,
  dropOversizedIngredients,
  isEndgameSize,
} from "@made-of/core/combine/recipe-size";

export type RecipePartType = "f" | "w" | "n" | "e";

const COMBINABLE: ReadonlySet<string> = new Set(["f", "w", "n", "e"]);

/** True if a link type can appear as a Combine ingredient. */
export function isCombinableLinkType(t: string): t is RecipePartType {
  return COMBINABLE.has(t);
}

/** Dedup + drop self-ref from a raw list of recipe-scoped edges. */
export function collectRecipeParts(
  edges: Iterable<{ type: string; targetId: string }>,
  outputId: string,
): { all: string[]; hadSelfRef: boolean } {
  const set = new Set<string>();
  let hadSelfRef = false;
  for (const e of edges) {
    if (!isCombinableLinkType(e.type)) continue;
    if (e.targetId === outputId) {
      hadSelfRef = true;
      continue;
    }
    set.add(e.targetId);
  }
  return { all: [...set], hadSelfRef };
}

/** Is this recipe's shape playable on its own?
 *
 *  - 1 part is allowed (surfaced as a "promote" action).
 *  - More parts than the board has cells is rejected: no group can hold it.
 *    Endgame sizes (8 and up) pass here; whether they play depends on the
 *    output's role in the theme (`dropOversizedIngredients`).
 *  - A recipe that only survived by dropping a self-ref AND ends up with
 *    <2 parts is rejected — collapsed 1-input ("recycled paper from water")
 *    reads as nonsense.
 */
export function isPlayableRecipe(input: { all: string[]; hadSelfRef: boolean }): boolean {
  const n = input.all.length;
  if (n < 1 || n > BOARD_CELLS) return false;
  if (input.hadSelfRef && n < 2) return false;
  return true;
}
