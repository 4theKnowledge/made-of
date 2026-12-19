/**
 * Reach (T-0839): how many combines an item is from what the player holds.
 * Missions pick make targets by it (a level's depth window) and the dealer
 * feeds the next step on a target's path.
 *
 * `have` is what a part can come from without making it: the base items,
 * this run's finds, the board and the hold, and for a head start the
 * lifetime collection (`runHave`). A target's `depth` is the number of
 * distinct makes to get it yourself, itself included, so it is never 0:
 * an item already held can still be a target (make it again). A shared
 * intermediate counts once (x + x → z is two makes, not three).
 *
 * Pure and deterministic: no RNG. The minimal set of makes is found by
 * relaxing best-known sets to a fixed point, which is exact on trees and a
 * close upper bound where routes share intermediates.
 */

import type { CombineRecipe } from "../types";
import type { ThemeBundle } from "./bundle";
import { recipeKey } from "./deal";

/** Depths past this are not tracked: `depth` returns Infinity. */
export const REACH_CAP = 4;

export interface Reach {
  /** Distinct makes to get `id` yourself (1..REACH_CAP), or Infinity. */
  depth(id: string): number;
  /** The recipes to make, in order, ending with the target's own. Empty
   *  when `id` is out of reach. */
  path(id: string): CombineRecipe[];
}

interface Best {
  /** Outputs to make, this one included. */
  makes: Set<string>;
  recipe: CombineRecipe;
}

/** Is recipe `a` a better way to make its output than `b` (same make count)? */
function before(a: CombineRecipe, b: CombineRecipe): boolean {
  return a.all.length !== b.all.length ? a.all.length < b.all.length : recipeKey(a) < recipeKey(b);
}

export function reachFrom(bundle: ThemeBundle, have: ReadonlySet<string>): Reach {
  const best = new Map<string, Best>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const rc of bundle.recipes) {
      const makes = new Set<string>([rc.out]);
      let ok = true;
      for (const part of rc.all) {
        if (have.has(part)) continue;
        const b = best.get(part);
        if (!b || part === rc.out) {
          ok = false;
          break;
        }
        for (const m of b.makes) makes.add(m);
      }
      if (!ok || makes.size > REACH_CAP) continue;
      const cur = best.get(rc.out);
      if (!cur || makes.size < cur.makes.size || (makes.size === cur.makes.size && before(rc, cur.recipe))) {
        if (cur && cur.recipe === rc && cur.makes.size === makes.size) continue;
        best.set(rc.out, { makes, recipe: rc });
        changed = true;
      }
    }
  }
  return {
    depth: (id) => best.get(id)?.makes.size ?? Infinity,
    path: (id) => {
      const b = best.get(id);
      if (!b) return [];
      return [...b.makes]
        .filter((m) => m !== id)
        .sort((x, y) => best.get(x)!.makes.size - best.get(y)!.makes.size || (x < y ? -1 : 1))
        .map((m) => best.get(m)!.recipe)
        .concat(b.recipe);
    },
  };
}

/** What a part can come from without making it, for this run: base
 *  ingredients, this run's finds and what's in play. Never the lifetime
 *  collection, even on a head start: a collection item still has to be
 *  dealt before it can be used (T-0839 tuning; the sim's head starts
 *  finished half as many one-step targets when it counted). */
export function runHave(
  state: { found: readonly string[]; board: ReadonlyArray<string | null>; hold: ReadonlyArray<string | null> },
  bundle: ThemeBundle,
): Set<string> {
  const have = new Set<string>(bundle.base);
  for (const id of state.found) have.add(id);
  for (const x of state.board) if (x) have.add(x);
  for (const x of state.hold) if (x) have.add(x);
  return have;
}
