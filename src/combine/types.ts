/**
 * The prebuilt `ThemeBundle` the Combine engine reads. Server-side with
 * the engine (D14): it holds the theme's recipes and indices, which a
 * thin client never receives. The shared shapes it is built from (theme
 * meta, recipes, item views, modes) live in `@made-of/core/combine/types`.
 */

import type { CombineItem, CombineRecipe, ThemeMeta } from "@made-of/core/combine/types";
import type { DailyConfig } from "./daily-config";

export interface ThemeBundle {
  theme: ThemeMeta;
  recipes: CombineRecipe[];
  /** Recipes indexed by every ingredient they contain, biggest first. */
  byIngredient: Map<string, CombineRecipe[]>;
  /** Every output item. */
  outputs: Set<string>;
  /** Every ingredient item. */
  ingredients: Set<string>;
  /** Ingredients that nothing makes — the raw stuff and tools we deal. */
  base: string[];
  /** Ingredients that are also outputs — made things we can chain through. */
  mid: string[];
  /** Items used anywhere as `w`. */
  tools: Set<string>;
  /** Outputs that nothing uses — finished goods, ship to the shelf. */
  terminal: Set<string>;
  /** Recipes grouped by `sort(all).join("+")` — alternative outputs for the
   *  same ingredient set. */
  sameIngredients: Map<string, CombineRecipe[]>;
  /** Item views for everything the bundle refers to. */
  items: Map<string, CombineItem>;
  /** Minimum band (1..n) each output can be made in. */
  outBand: Map<string, number>;
  /** When set, this bundle was built for a daily run and carries the
   *  daily config it was built with. Informational. */
  dailyConfig?: DailyConfig | null;
}
