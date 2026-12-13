import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import {
  requireAdminFor,
  assertInvariants,
  invariantResponse,
  isInvariantViolation,
} from "@/lib/admin-guard";
import { invalidateRunsForItems } from "@/combine/run-store";
import { reloadSnapshot } from "@/graph/live";
import { trimOrNull } from "@/lib/kb-ops/fields";

/** PATCH /api/admin/recipes/[id] — update label or position.
 *  Position collisions within the same itemId return 409. */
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

  const patch: Partial<typeof schema.recipes.$inferInsert> = {};
  if ("label" in body) patch.label = trimOrNull(body.label as string | null);
  if (typeof body.position === "number" && Number.isInteger(body.position) && body.position >= 0) {
    patch.position = body.position;
  }

  if (Object.keys(patch).length === 0) {
    return Response.json({ error: "no_fields" }, { status: 400 });
  }

  const db = getDb();
  try {
    const [updated] = await db
      .update(schema.recipes)
      .set(patch)
      .where(eq(schema.recipes.id, id))
      .returning();
    if (!updated) return Response.json({ error: "not_found" }, { status: 404 });
    // Position affects recipe ordering (which recipe is primary). Label
    // is cosmetic — skip invalidation for label-only edits.
    // The label lives in the snapshot too, so every edit reloads it
    // (T-0693); only a position change ends runs.
    await reloadSnapshot();
    const invalidatedRuns = "position" in patch ? await invalidateRunsForItems([updated.itemId]) : 0;
    return Response.json({ recipe: updated, invalidatedRuns });
  } catch (e) {
    // unique_violation on (itemId, position)
    if (e instanceof Error && /unique/i.test(e.message)) {
      return Response.json({ error: "position_conflict" }, { status: 409 });
    }
    throw e;
  }
}

/** DELETE /api/admin/recipes/[id] — removes the recipe and cascades its links. */
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { id } = await params;

  const db = getDb();
  try {
    let deleted: typeof schema.recipes.$inferSelect | undefined;
    await db.transaction(async (tx) => {
      const [row] = await tx
        .delete(schema.recipes)
        .where(eq(schema.recipes.id, id))
        .returning();
      deleted = row;
      if (!row) return;
      await assertInvariants(tx);
    });
    if (!deleted) return Response.json({ error: "not_found" }, { status: 404 });
    await reloadSnapshot();
    const invalidatedRuns = await invalidateRunsForItems([deleted.itemId]);
    return Response.json({ ok: true, invalidatedRuns });
  } catch (err) {
    if (isInvariantViolation(err)) return invariantResponse(err.audit);
    throw err;
  }
}
