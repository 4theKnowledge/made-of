/**
 * Load the KB projection the audits read (T-0687). Content tables only:
 * items, recipes, links, evidence, sources, themes, kinds. Never player
 * tables. Read on demand per audit call; nothing is cached across calls.
 */

import { getDb, schema } from "@/db/client";
import type { Exec } from "@/lib/kb-evidence";
import { auditDb } from "@/data/invariants";
import { itemIdForSlug } from "@/data/rows";
import type { AuditInput } from "./audits";

/** Reads through `db`: pass a transaction to audit uncommitted writes (the
 *  impact report, T-0695). */
export async function loadAuditInput(db: Exec = getDb()): Promise<AuditInput> {
  const [items, recipes, links, evidence, evidenceSources, sources, themes, members, kinds, invariants] =
    await Promise.all([
      db
        .select({
          id: schema.items.id,
          slug: schema.items.slug,
          name: schema.items.name,
          tier: schema.items.tier,
          kind: schema.items.kind,
          status: schema.items.status,
          isCanary: schema.items.isCanary,
          isCombineExcluded: schema.items.isCombineExcluded,
          pictogram: schema.items.pictogram,
          symbol: schema.items.symbol,
          fact: schema.items.fact,
          factRecipeKey: schema.items.factRecipeKey,
          subkind: schema.items.subkind,
        })
        .from(schema.items),
      db
        .select({ id: schema.recipes.id, itemId: schema.recipes.itemId, position: schema.recipes.position })
        .from(schema.recipes),
      db
        .select({
          id: schema.links.id,
          type: schema.links.type,
          recipeId: schema.links.recipeId,
          itemId: schema.links.itemId,
          targetItemId: schema.links.targetItemId,
          confidence: schema.links.confidence,
          isCanary: schema.links.isCanary,
        })
        .from(schema.links),
      db
        .select({ id: schema.linkEvidence.id, linkId: schema.linkEvidence.linkId, stance: schema.linkEvidence.stance })
        .from(schema.linkEvidence),
      db
        .select({ evidenceId: schema.evidenceSources.evidenceId, sourceId: schema.evidenceSources.sourceId })
        .from(schema.evidenceSources),
      db.select({ id: schema.sources.id, code: schema.sources.code, url: schema.sources.url }).from(schema.sources),
      db
        .select({ code: schema.combineThemes.code, label: schema.combineThemes.label, isPublished: schema.combineThemes.isPublished })
        .from(schema.combineThemes),
      db
        .select({ itemId: schema.itemCombineThemes.itemId, themeCode: schema.itemCombineThemes.themeCode })
        .from(schema.itemCombineThemes),
      db
        .select({
          code: schema.kinds.code,
          label: schema.kinds.label,
          description: schema.kinds.description,
          parent: schema.kinds.parent,
          pictogram: schema.kinds.pictogram,
        })
        .from(schema.kinds),
      auditDb(db),
    ]);

  const sourcesByEvidence = new Map<string, string[]>();
  for (const es of evidenceSources) {
    sourcesByEvidence.set(es.evidenceId, [...(sourcesByEvidence.get(es.evidenceId) ?? []), es.sourceId]);
  }
  const memberMap = new Map<string, Set<string>>();
  for (const m of members) {
    const set = memberMap.get(m.themeCode) ?? new Set<string>();
    set.add(m.itemId);
    memberMap.set(m.themeCode, set);
  }
  return {
    items,
    recipes,
    links,
    evidence: evidence.map((e) => ({ ...e, sourceIds: sourcesByEvidence.get(e.id) ?? [] })),
    sources,
    themes,
    members: memberMap,
    // Sub-kinds have no pictogram rule yet: the pictograms audit checks top-level kinds.
    kinds: new Map(kinds.filter((k) => !k.parent).map((k) => [k.code, k.pictogram])),
    kindRows: kinds.map(({ code, label, description, parent }) => ({ code, label, description, parent })),
    idForSlug: itemIdForSlug,
    invariants,
  };
}
