/**
 * Fact drift control (T-0788).
 *
 * An item's fact describes the thing and threads through what it is made
 * of (KB content rules 2, "Fact"). When its recipes change later, the fact
 * may name parts it no longer has. So every fact is stamped with a hash of
 * the recipes it was written against (`items.fact_recipe_key`), and a
 * changed hash flags the fact as stale:
 *
 * - KB approval stamps every item whose fact the batch sets (item.text with
 *   a fact, item.add), after the whole batch applies, so a recipe added in
 *   the same batch counts as the one the fact was written against.
 * - The admin item editor stamps when it saves a fact.
 * - The impact report warns when a batch makes a stamped fact stale.
 * - The `facts` audit lists stale and never-stamped facts.
 *
 * The hash covers each recipe's parts (link type and part id, sorted, so
 * reordering is not a change) and the item-level links (for raw items,
 * where they come from). Canary links are left out: they are not content.
 * Any change counts, even one the fact wouldn't care about; rewriting a
 * fact is cheap and errs safe.
 */

import { createHash } from "node:crypto";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { schema } from "@/db/client";
import type { Exec } from "@/lib/kb-evidence";

export interface FactLink {
  /** The recipe the link belongs to, or null for an item-level link. */
  recipeId: string | null;
  type: string;
  targetItemId: string;
  isCanary: boolean;
}

/** The stamp for one item's links (recipe-level and item-level). */
export function factRecipeKey(links: FactLink[]): string {
  const byRecipe = new Map<string, string[]>();
  for (const l of links) {
    if (l.isCanary) continue;
    const k = l.recipeId ?? "item";
    byRecipe.set(k, [...(byRecipe.get(k) ?? []), `${l.type}:${l.targetItemId}`]);
  }
  const recipes = [...byRecipe.entries()]
    .map(([k, parts]) => `${k === "item" ? "item" : "recipe"}[${parts.sort().join(",")}]`)
    .sort();
  return createHash("sha256").update(recipes.join("|")).digest("hex").slice(0, 16);
}


/** Current keys for the given items (all items when `ids` is omitted). */
export async function currentFactKeys(db: Exec, ids?: string[]): Promise<Map<string, string>> {
  if (ids && !ids.length) return new Map();
  const recipeLinks = await db
    .select({
      itemId: schema.recipes.itemId,
      recipeId: schema.links.recipeId,
      type: schema.links.type,
      targetItemId: schema.links.targetItemId,
      isCanary: schema.links.isCanary,
    })
    .from(schema.links)
    .innerJoin(schema.recipes, eq(schema.recipes.id, schema.links.recipeId))
    .where(ids ? inArray(schema.recipes.itemId, ids) : undefined);
  const itemLinks = await db
    .select({
      itemId: schema.links.itemId,
      type: schema.links.type,
      targetItemId: schema.links.targetItemId,
      isCanary: schema.links.isCanary,
    })
    .from(schema.links)
    .where(ids ? inArray(schema.links.itemId, ids) : isNotNull(schema.links.itemId));
  const by = new Map<string, FactLink[]>();
  for (const id of ids ?? []) by.set(id, []);
  for (const l of recipeLinks) by.set(l.itemId, [...(by.get(l.itemId) ?? []), l]);
  for (const l of itemLinks) {
    if (!l.itemId) continue;
    by.set(l.itemId, [...(by.get(l.itemId) ?? []), { ...l, recipeId: null }]);
  }
  return new Map([...by].map(([id, links]) => [id, factRecipeKey(links)]));
}

/** Stamp these items' facts with their current recipes. */
export async function stampFacts(db: Exec, ids: string[]): Promise<void> {
  const keys = await currentFactKeys(db, [...new Set(ids)]);
  for (const [id, key] of keys) {
    await db.update(schema.items).set({ factRecipeKey: key }).where(eq(schema.items.id, id));
  }
}

/** Items whose stamped fact no longer matches their recipes. */
export async function staleFacts(db: Exec): Promise<Array<{ id: string; name: string }>> {
  const stamped = await db
    .select({ id: schema.items.id, name: schema.items.name, key: schema.items.factRecipeKey })
    .from(schema.items)
    .where(and(isNotNull(schema.items.factRecipeKey), eq(schema.items.isCanary, false)));
  if (!stamped.length) return [];
  const now = await currentFactKeys(db);
  return stamped.filter((s) => (now.get(s.id) ?? factRecipeKey([])) !== s.key).map(({ id, name }) => ({ id, name }));
}
