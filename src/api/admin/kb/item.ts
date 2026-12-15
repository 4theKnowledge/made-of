import { eq, inArray, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";
import { collectRecipeParts, isEndgameSize, isPlayableRecipe } from "@/combine/parts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET /api/admin/kb/item?id= or ?slug= — one item's neighbourhood for the
 *  KB MCP (T-0687): its fields, its recipes with named parts, how Combine
 *  sees each recipe (playable, promote), its item-level links out, links
 *  in, its themes, and each link's confidence, canary flag and evidence
 *  count. One item only (hard rule: never the whole graph). Contract:
 *  KbItemResponse. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const p = new URL(req.url).searchParams;
  const id = p.get("id");
  const slug = p.get("slug");
  if ((!id && !slug) || (id && !UUID.test(id))) return Response.json({ error: "id_or_slug_required" }, { status: 400 });

  const db = getDb();
  const [item] = await db
    .select()
    .from(schema.items)
    .where(id ? eq(schema.items.id, id) : eq(schema.items.slug, slug!))
    .limit(1);
  if (!item) return Response.json({ error: "not_found" }, { status: 404 });

  const recipes = await db
    .select({ id: schema.recipes.id, position: schema.recipes.position, label: schema.recipes.label })
    .from(schema.recipes)
    .where(eq(schema.recipes.itemId, item.id))
    .orderBy(schema.recipes.position);
  const recipeIds = recipes.map((r) => r.id);
  const links = await db
    .select()
    .from(schema.links)
    .where(
      recipeIds.length
        ? or(inArray(schema.links.recipeId, recipeIds), eq(schema.links.itemId, item.id), eq(schema.links.targetItemId, item.id))
        : or(eq(schema.links.itemId, item.id), eq(schema.links.targetItemId, item.id)),
    );
  // Owners of the recipes behind incoming recipe links.
  const inRecipeIds = links.filter((l) => l.targetItemId === item.id && l.recipeId).map((l) => l.recipeId!);
  const owners = inRecipeIds.length
    ? await db
        .select({ id: schema.recipes.id, itemId: schema.recipes.itemId })
        .from(schema.recipes)
        .where(inArray(schema.recipes.id, inRecipeIds))
    : [];
  const ownerOf = new Map(owners.map((o) => [o.id, o.itemId]));
  const ids = new Set<string>([item.id]);
  for (const l of links) {
    ids.add(l.targetItemId);
    if (l.itemId) ids.add(l.itemId);
    if (l.recipeId && ownerOf.has(l.recipeId)) ids.add(ownerOf.get(l.recipeId)!);
  }
  const [names, evidence, themes] = await Promise.all([
    db
      .select({ id: schema.items.id, slug: schema.items.slug, name: schema.items.name, status: schema.items.status })
      .from(schema.items)
      .where(inArray(schema.items.id, [...ids])),
    links.length
      ? db
          .select({ linkId: schema.linkEvidence.linkId, n: sql<number>`count(*)::int` })
          .from(schema.linkEvidence)
          .where(inArray(schema.linkEvidence.linkId, links.map((l) => l.id)))
          .groupBy(schema.linkEvidence.linkId)
      : Promise.resolve([]),
    db
      .select({ code: schema.itemCombineThemes.themeCode, source: schema.itemCombineThemes.source })
      .from(schema.itemCombineThemes)
      .where(eq(schema.itemCombineThemes.itemId, item.id)),
  ]);
  const nameOf = new Map(names.map((n) => [n.id, n]));
  const evidenceOf = new Map(evidence.map((e) => [e.linkId, e.n]));
  const view = (l: (typeof links)[number], other: string) => ({
    linkId: l.id,
    type: l.type,
    confidence: l.confidence,
    isCanary: l.isCanary,
    note: l.note,
    evidence: evidenceOf.get(l.id) ?? 0,
    item: nameOf.get(other) ?? { id: other, slug: "?", name: "?", status: "?" },
  });

  const recipeSet = new Set(recipeIds);
  // Another item's recipe uses this one as a part (recipe-scoped f/w/n/e).
  const usedAsPart = links.some(
    (l) => l.targetItemId === item.id && l.recipeId != null && !recipeSet.has(l.recipeId) && ["f", "w", "n", "e"].includes(l.type),
  );
  return Response.json({
    item: {
      id: item.id,
      slug: item.slug,
      name: item.name,
      tier: item.tier,
      kind: item.kind,
      subkind: item.subkind,
      status: item.status,
      fact: item.fact,
      firstAppeared: item.firstAppeared,
      symbol: item.symbol,
      tags: item.tags,
      isCanary: item.isCanary,
      isCombineExcluded: item.isCombineExcluded,
      hasPictogram: !!item.pictogram,
    },
    themes,
    recipes: recipes.map((r) => {
      const own = links.filter((l) => l.recipeId === r.id);
      const parts = collectRecipeParts(own.map((l) => ({ type: l.type, targetId: l.targetItemId })), item.id);
      // Over 7 parts plays only while nothing uses the item (T-0736). Judged
      // on every recipe here; the theme bundle judges it per theme.
      const endgame = isEndgameSize(parts.all.length);
      const playable = isPlayableRecipe(parts) && !(endgame && usedAsPart);
      return {
        id: r.id,
        position: r.position,
        label: r.label,
        combine: { parts: parts.all.length, playable, promote: playable && parts.all.length === 1, endgame },
        parts: own.map((l) => view(l, l.targetItemId)),
      };
    }),
    linksOut: links.filter((l) => l.itemId === item.id).map((l) => view(l, l.targetItemId)),
    linksIn: links
      .filter((l) => l.targetItemId === item.id && !(l.recipeId && recipeSet.has(l.recipeId)))
      .map((l) => ({ ...view(l, l.itemId ?? ownerOf.get(l.recipeId!) ?? "?"), recipeId: l.recipeId })),
  });
}
