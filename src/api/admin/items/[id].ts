import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import {
  requireAdminFor,
  assertInvariants,
  invariantResponse,
  isInvariantViolation,
} from "@/lib/admin-guard";
import { firstAppearedFields, normaliseName, pictogramValue, trimOrNull } from "@/lib/kb-ops/fields";
import { topKindError } from "@/lib/kb-ops/spec";
import type { ItemKind, ItemStatus, Tier } from "@/db/schema";
import { invalidateRunsForItems, invalidateRunsForThemes } from "@/combine/run-store";
import { reloadSnapshot } from "@/graph/live";
import { stampFacts } from "@/lib/fact-stamp";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { id } = await params;

  const db = getDb();
  const [item] = await db.select().from(schema.items).where(eq(schema.items.id, id)).limit(1);
  if (!item) return Response.json({ error: "not_found" }, { status: 404 });

  const [recipes, outLinks, inLinks] = await Promise.all([
    db.select().from(schema.recipes).where(eq(schema.recipes.itemId, id)),
    db.select().from(schema.links).where(eq(schema.links.itemId, id)),
    db.select().from(schema.links).where(eq(schema.links.targetItemId, id)),
  ]);
  const recipeIds = recipes.map((r) => r.id);
  const recipeLinks = recipeIds.length
    ? (await db.select().from(schema.links)).filter((l) => l.recipeId && recipeIds.includes(l.recipeId))
    : [];

  return Response.json({
    item,
    recipes,
    recipeLinks,
    itemLinks: outLinks,
    incomingLinks: inLinks,
  });
}

/** PATCH /api/admin/items/[id] — update core fields.
 *  Body: any subset of { name, tier, kind, firstAppeared, symbol, fact, tags, status, isCanary }. */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { id } = await params;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const patch: Partial<typeof schema.items.$inferInsert> = { updatedAt: new Date() };
  if (typeof body.name === "string") patch.name = normaliseName(body.name);
  if (typeof body.tier === "string") patch.tier = body.tier as Tier;
  if (typeof body.kind === "string") {
    // An item's kind is always top-level (T-0802): Combine reads it.
    const bad = await topKindError(getDb(), body.kind);
    if (bad) return Response.json({ error: bad.error, message: bad.message }, { status: bad.status });
    patch.kind = body.kind as ItemKind;
  }
  if ("subkind" in body || typeof body.kind === "string") {
    const sub = await subkindFor(id, typeof body.kind === "string" ? body.kind : null, "subkind" in body ? (body.subkind as string | null) : undefined);
    if (typeof sub === "object" && sub) return Response.json(sub, { status: 400 });
    if (sub !== undefined) patch.subkind = sub as string | null;
  }
  if ("firstAppeared" in body) Object.assign(patch, firstAppearedFields(body.firstAppeared as string | null));
  if ("symbol" in body) patch.symbol = trimOrNull(body.symbol as string | null);
  if (typeof body.fact === "string") patch.fact = body.fact;
  if (Array.isArray(body.tags)) patch.tags = body.tags as string[];
  if (typeof body.status === "string") patch.status = body.status as ItemStatus;
  if (typeof body.isCanary === "boolean") patch.isCanary = body.isCanary;
  if (typeof body.isCombineExcluded === "boolean") {
    patch.isCombineExcluded = body.isCombineExcluded;
  }
  if ("pictogram" in body) {
    const result = pictogramValue(body.pictogram);
    if (!result.ok) return Response.json({ error: "bad_pictogram", details: result.errors }, { status: 400 });
    patch.pictogram = result.value;
  }

  // Scope the audit: only shape-affecting fields can regress invariants.
  // Editorial fields (fact, pictogram, firstAppeared, symbol, tags, status,
  // isCanary) can't orphan an item or create a dead-end raw, so skip the
  // ~30ms snapshot rebuild for those.
  const needsAudit =
    "tier" in patch ||
    "kind" in patch ||
    "isCombineExcluded" in patch ||
    "name" in patch;

  const db = getDb();
  try {
    let updated: typeof schema.items.$inferSelect | undefined;
    await db.transaction(async (tx) => {
      const [row] = await tx
        .update(schema.items)
        .set(patch)
        .where(eq(schema.items.id, id))
        .returning();
      updated = row;
      // A fact saved here is written against today's recipes (T-0788).
      if (row && "fact" in patch) await stampFacts(tx, [id]);
      if (!row) return;
      if (needsAudit) await assertInvariants(tx);
    });
    if (!updated) return Response.json({ error: "not_found" }, { status: 404 });
    // Only structural changes alter the playable bundle. isCanary gates
    // whether an item/link enters the bundle at all. Editorial edits
    // (name, pictogram, fact, tags, firstAppeared, symbol) are cosmetic —
    // don't disrupt runs.
    const structural =
      "tier" in patch ||
      "kind" in patch ||
      "status" in patch ||
      "isCombineExcluded" in patch ||
      "isCanary" in patch;
    // Every edit reloads the snapshot so item pages, bundles and share
    // images show it (T-0693); only structural ones end runs.
    await reloadSnapshot();
    const invalidatedRuns = structural ? await invalidateRunsForItems([id]) : 0;
    return Response.json({ item: updated, invalidatedRuns });
  } catch (err) {
    if (isInvariantViolation(err)) return invariantResponse(err.audit);
    throw err;
  }
}

/** DELETE /api/admin/items/[id] — only allowed if nothing targets this item. */
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { id } = await params;

  const db = getDb();
  const incoming = await db
    .select({ id: schema.links.id })
    .from(schema.links)
    .where(eq(schema.links.targetItemId, id))
    .limit(1);
  if (incoming.length) {
    return Response.json(
      { error: "has_incoming_links", message: "Remove inbound links before deleting." },
      { status: 409 },
    );
  }

  // Resolve themes before the delete so the cascaded itemCombineThemes rows
  // don't disappear before we can read them.
  const themeRowsBefore = await db
    .select({ themeCode: schema.itemCombineThemes.themeCode })
    .from(schema.itemCombineThemes)
    .where(eq(schema.itemCombineThemes.itemId, id));

  try {
    let deleted: typeof schema.items.$inferSelect | undefined;
    await db.transaction(async (tx) => {
      const [row] = await tx
        .delete(schema.items)
        .where(eq(schema.items.id, id))
        .returning();
      deleted = row;
      if (!row) return;
      await assertInvariants(tx);
    });
    if (!deleted) return Response.json({ error: "not_found" }, { status: 404 });
    await reloadSnapshot();
    const invalidatedRuns = await invalidateRunsForThemes(
      themeRowsBefore.map((r) => r.themeCode),
    );
    return Response.json({ ok: true, invalidatedRuns });
  } catch (err) {
    if (isInvariantViolation(err)) return invariantResponse(err.audit);
    throw err;
  }
}

/** The sub-kind to write (T-0802): `undefined` leaves it, a code or null
 *  sets it, an object is a 400 body. A kind change drops a sub-kind that no
 *  longer fits, unless the same request sets one that does. */
async function subkindFor(
  id: string,
  newKind: string | null,
  asked: string | null | undefined,
): Promise<string | null | undefined | { error: string; message: string }> {
  const db = getDb();
  const [item] = await db.select({ kind: schema.items.kind, subkind: schema.items.subkind }).from(schema.items).where(eq(schema.items.id, id)).limit(1);
  if (!item) return undefined;
  const kind = newKind ?? item.kind;
  const want = asked === undefined ? item.subkind : asked ? String(asked).trim().toLowerCase() || null : null;
  if (!want) return asked === undefined && !item.subkind ? undefined : null;
  const [row] = await db.select({ parent: schema.kinds.parent }).from(schema.kinds).where(eq(schema.kinds.code, want)).limit(1);
  if (row?.parent === kind) return asked === undefined ? undefined : want;
  if (asked === undefined) return null; // the kind changed under it
  return { error: "subkind_mismatch", message: `${want} is not a sub-kind of ${kind}` };
}
