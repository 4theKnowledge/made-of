/**
 * Theme membership writes, shared by `POST /api/admin/combine-themes/[id]/members`
 * and the knowledge-base `theme.members` op (T-0695, playbook G11), so a
 * proposal changes a theme exactly as the theme builder does: the closure
 * expands manual adds and prunes what fell out of it (T-0288), and any write
 * bumps the theme's collection version (T-0217).
 */

import { and, eq, inArray } from "drizzle-orm";
import { schema } from "@/db/client";
import { isClosureEnabled, reconcileClosureMembers, type ClosureConfig } from "@/combine/closure";
import { loadGraphForClosure } from "@/combine/closure-graph-db";
import { bumpCollectionVersion } from "@/combine/theme-version";
import type { Exec, Tx } from "@/lib/kb-evidence";

export interface MembershipPlan {
  manualAdd: string[];
  closureAdd: string[];
  remove: string[];
  closureRemove: string[];
}

/** What a membership change writes, with the theme's closure applied unless
 *  `applyClosure` is false. Reads through `db`, so inside a transaction it
 *  sees items created earlier in it. */
export async function planMembership(
  db: Exec,
  theme: { code: string; closureConfig: unknown },
  addRaw: string[],
  remove: string[],
  applyClosure: boolean,
): Promise<MembershipPlan> {
  const manualAdd = new Set(addRaw);
  const closureAdd = new Set<string>();
  const closureRemove = new Set<string>();
  const config = theme.closureConfig as ClosureConfig | null;
  if (applyClosure && isClosureEnabled(config)) {
    const graph = await loadGraphForClosure(db);
    const existing = await db
      .select({ itemId: schema.itemCombineThemes.itemId, source: schema.itemCombineThemes.source })
      .from(schema.itemCombineThemes)
      .where(eq(schema.itemCombineThemes.themeCode, theme.code));
    const removeSet = new Set(remove);
    // Manual seeds after this op: (existing manuals − explicit removes) ∪ addRaw.
    // Seeds come from the manual set only (T-0288): seeding from closure rows
    // would re-ingest them and defeat pruning.
    const manualSeeds = new Set<string>();
    for (const r of existing) if (r.source === "manual" && !removeSet.has(r.itemId)) manualSeeds.add(r.itemId);
    for (const id of addRaw) manualSeeds.add(id);
    const currentClosure = existing
      .filter((r) => r.source === "closure" && !removeSet.has(r.itemId))
      .map((r) => r.itemId);
    const reconciled = reconcileClosureMembers({
      items: graph.items,
      recipes: graph.recipes,
      manualSeeds,
      currentClosure,
      config: config as ClosureConfig,
    });
    for (const id of reconciled.toAdd) if (!manualAdd.has(id)) closureAdd.add(id);
    for (const id of reconciled.toRemove) closureRemove.add(id);
  }
  return { manualAdd: [...manualAdd], closureAdd: [...closureAdd], remove, closureRemove: [...closureRemove] };
}

/** Write a plan and bump the collection version if anything changed.
 *  Returns whether it wrote. */
export async function writeMembership(tx: Tx, themeCode: string, plan: MembershipPlan): Promise<boolean> {
  const t = schema.itemCombineThemes;
  if (plan.remove.length) {
    await tx.delete(t).where(and(eq(t.themeCode, themeCode), inArray(t.itemId, plan.remove)));
  }
  // Guarded on source='closure' so a manual row sharing an id stays.
  if (plan.closureRemove.length) {
    await tx
      .delete(t)
      .where(and(eq(t.themeCode, themeCode), eq(t.source, "closure"), inArray(t.itemId, plan.closureRemove)));
  }
  // A manual add promotes a closure row; a closure add never demotes a manual one.
  if (plan.manualAdd.length) {
    await tx
      .insert(t)
      .values(plan.manualAdd.map((itemId) => ({ itemId, themeCode, source: "manual" })))
      .onConflictDoUpdate({ target: [t.itemId, t.themeCode], set: { source: "manual" } });
  }
  if (plan.closureAdd.length) {
    await tx
      .insert(t)
      .values(plan.closureAdd.map((itemId) => ({ itemId, themeCode, source: "closure" })))
      .onConflictDoNothing();
  }
  const wrote = plan.remove.length + plan.closureRemove.length + plan.manualAdd.length + plan.closureAdd.length > 0;
  // Any membership mutation changes the discoverable set (T-0217).
  if (wrote) await bumpCollectionVersion(tx, themeCode);
  return wrote;
}
