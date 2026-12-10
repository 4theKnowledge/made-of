/**
 * The tutorial's own recipe set (T-0400).
 *
 * The tutorial runs on this small, fixed bundle instead of a live theme
 * bundle, so it never depends on the knowledge base: renaming or deleting
 * an item, or adding a recipe that happens to match two lesson tiles, can't
 * break a lesson. It's a closed world: only these recipes exist, so no
 * surprise combos fire and the Recipes button only suggests what a lesson
 * expects.
 *
 * Every recipe here mirrors a real one in the knowledge base so the
 * tutorial never teaches something the real game doesn't do. The drift test
 * in `__tests__/tutorial.test.ts` fails CI if the KB moves away from these.
 *
 * Pictograms are looked up by item name at render time (the pictogram
 * bundle in <head>), so the tiles get the live art when it exists and the
 * kind fallback otherwise. Nothing here goes to the server.
 */

import type { Tier, ItemKind } from "../db/schema";
import { assembleBundle } from "./data";
import type { ThemeBundle } from "./types";
import type { CombineItem, CombineRecipe } from "@made-of/core/combine/types";

interface TutItem {
  slug: string;
  tier: Tier;
  kind: ItemKind;
  fact: string;
}

export const TUTORIAL_ITEMS: readonly TutItem[] = [
  { slug: "egg", tier: "M", kind: "food", fact: "A good laying hen produces around 300 eggs a year." },
  { slug: "flour", tier: "M", kind: "food", fact: "People were grinding wild plants into flour at least 30,000 years ago, long before farming." },
  { slug: "pasta", tier: "P", kind: "food", fact: "There are over 300 named pasta shapes, each made to hold sauce differently." },
  { slug: "lemon", tier: "M", kind: "food", fact: "Sailors ate lemons to prevent scurvy long before anyone knew about vitamin C." },
  { slug: "sugar", tier: "M", kind: "food", fact: "Sugar crystals were first made in India around 1,700 years ago." },
  { slug: "water", tier: "N", kind: "mineral", fact: "Two hydrogen atoms and one oxygen. Some of the water on Earth is thought to be older than the sun." },
  { slug: "lemonade", tier: "P", kind: "food", fact: "Lemonade sellers in 1600s Paris carried tanks on their backs and poured cups in the street." },
  { slug: "milk", tier: "M", kind: "food", fact: "Mostly water, with about 3.5% fat. People began milking animals about 9,000 years ago." },
  { slug: "butter", tier: "P", kind: "food", fact: "It takes about 21 litres of milk to make one kilogram of butter." },
  { slug: "cream", tier: "M", kind: "food", fact: "Leave fresh milk to stand and the cream rises to the top, because fat is lighter than water." },
  { slug: "coffee", tier: "P", kind: "food", fact: "People in Yemen were brewing coffee by the 1400s." },
  { slug: "latte", tier: "P", kind: "food", fact: "Latte just means milk in Italian." },
  { slug: "salt", tier: "M", kind: "food", fact: "People were making salt at least 8,000 years ago." },
  { slug: "cheese", tier: "P", kind: "food", fact: "About 10 litres of milk go into each kilogram of hard cheese." },
  { slug: "oven", tier: "P", kind: "tool", fact: "Ovens bake by surrounding food with hot air and radiating heat." },
  { slug: "cake", tier: "P", kind: "food", fact: "Baking powder, invented in the 1840s, replaced hours of beating air into the batter." },
  { slug: "cocoa", tier: "M", kind: "food", fact: "Cocoa beans grow in pods on the trunk of the cacao tree, not on its branches." },
  { slug: "chocolate", tier: "P", kind: "food", fact: "For most of its history chocolate was a drink; the first chocolate bar was made in 1847." },
  // Fillers: real items with no recipe in this bundle. Lessons use them to
  // keep the tray from emptying (which would re-deal or end the run).
  { slug: "apple", tier: "M", kind: "food", fact: "An apple floats because about a quarter of it is air." },
  { slug: "tomato", tier: "M", kind: "food", fact: "Tomatoes reached Europe from the Americas in the 1500s and were long thought to be poisonous." },
];

/** `[output, ...ingredients]`, all "made from". One ingredient = a
 *  promote recipe (tap the tile's ↑ badge). */
export const TUTORIAL_RECIPES: readonly (readonly string[])[] = [
  ["pasta", "egg", "flour"],
  ["lemonade", "lemon", "sugar", "water"],
  ["butter", "milk"],
  ["cream", "milk"],
  ["latte", "coffee", "milk"],
  ["cheese", "milk", "salt"],
  // Missions lesson: a recipe used nowhere else, so the mission target is
  // plainly new (T-0447).
  ["chocolate", "cocoa", "sugar"],
  // The big one (Chains lesson): six ingredients in a winding chain.
  ["cake", "flour", "sugar", "egg", "butter", "milk", "oven"],
];

/** Bundle id for a tutorial slug. Prefixed so a tutorial tile can never be
 *  mistaken for a live item id. */
export function tutId(slug: string): string {
  return `tut-${slug}`;
}

let cached: ThemeBundle | null = null;

export function tutorialBundle(): ThemeBundle {
  if (cached) return cached;
  const items = new Map<string, CombineItem>();
  for (const it of TUTORIAL_ITEMS) {
    items.set(tutId(it.slug), {
      id: tutId(it.slug),
      slug: it.slug,
      name: it.slug,
      tier: it.tier,
      symbol: null,
      fact: it.fact,
      kind: it.kind,
      pictogram: null,
    });
  }
  const recipes: CombineRecipe[] = TUTORIAL_RECIPES.map(([out, ...ins]) => {
    const from = ins.map(tutId);
    return {
      id: `tut-recipe-${out}-${ins.join("-")}`,
      out: tutId(out),
      from,
      with: [],
      needs: [],
      evolved: [],
      all: [...new Set(from)],
      lvl: 0,
      band: 1,
    };
  });
  cached = assembleBundle(
    { k: "tutorial", name: "Tutorial", desc: "", ages: ["Kitchen"], collectionVersion: 0 },
    recipes,
    items,
  );
  return cached;
}
