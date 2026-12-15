import { count, eq, or } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";
import { pictogramValue } from "@/lib/kb-ops/fields";
import { reloadSnapshot } from "@/graph/live";

/** PATCH /api/admin/kinds/[id] — update label, description, or position.
 *  code is immutable (would cascade across items.kind; too risky to expose
 *  as a casual rename). To change a code, delete + recreate while no items
 *  reference it. */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { id } = await params;
  const code = decodeURIComponent(id);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const patch: Partial<typeof schema.kinds.$inferInsert> = { updatedAt: new Date() };
  if (typeof body.label === "string") {
    const label = body.label.trim();
    if (!label) return Response.json({ error: "label_required" }, { status: 400 });
    patch.label = label;
  }
  if ("description" in body) {
    const d = body.description as string | null;
    patch.description = d && d.trim() ? d.trim() : null;
  }
  if (typeof body.position === "number" && Number.isInteger(body.position) && body.position >= 0) {
    patch.position = body.position;
  }
  if ("pictogram" in body) {
    const result = pictogramValue(body.pictogram);
    if (!result.ok) return Response.json({ error: "bad_pictogram", details: result.errors }, { status: 400 });
    patch.pictogram = result.value;
  }

  // {updatedAt} alone shouldn't be a valid patch.
  if (Object.keys(patch).length === 1) {
    return Response.json({ error: "no_fields" }, { status: 400 });
  }

  const db = getDb();
  const [updated] = await db
    .update(schema.kinds)
    .set(patch)
    .where(eq(schema.kinds.code, code))
    .returning();
  if (!updated) return Response.json({ error: "not_found" }, { status: 404 });
  // Kind PATCH only accepts cosmetic fields (label, description, position,
  // pictogram) — none affect which items are playable, so no Combine
  // invalidation. Kind pictograms live in the snapshot and the client
  // pictogram bundle (T-0396), so a pictogram edit reloads it.
  if ("pictogram" in patch) await reloadSnapshot();
  return Response.json({ kind: updated });
}

/** DELETE /api/admin/kinds/[id] — refused if any item still uses the code. */
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { id } = await params;
  const code = decodeURIComponent(id);

  const db = getDb();
  const [usage] = await db
    .select({ n: count() })
    .from(schema.items)
    .where(or(eq(schema.items.kind, code), eq(schema.items.subkind, code)));
  if (usage && usage.n > 0) {
    return Response.json(
      { error: "in_use", message: `${usage.n} item(s) still use this kind. Retag them first.` },
      { status: 409 },
    );
  }

  const [child] = await db.select({ code: schema.kinds.code }).from(schema.kinds).where(eq(schema.kinds.parent, code)).limit(1);
  if (child) {
    return Response.json({ error: "has_subkinds", message: `Sub-kinds sit under this kind (${child.code}). Remove them first.` }, { status: 409 });
  }

  const [deleted] = await db
    .delete(schema.kinds)
    .where(eq(schema.kinds.code, code))
    .returning();
  if (!deleted) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json({ ok: true });
}
