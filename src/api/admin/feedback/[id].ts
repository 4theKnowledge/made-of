import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";

const STATUSES = new Set(schema.feedbackStatusEnum.enumValues);

/** PATCH /api/admin/feedback/[id] — flip status, write an admin note. */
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

  const patch: Partial<typeof schema.feedback.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (typeof body.status === "string") {
    if (!STATUSES.has(body.status as schema.FeedbackStatus)) {
      return Response.json({ error: "invalid_status" }, { status: 400 });
    }
    patch.status = body.status as schema.FeedbackStatus;
  }

  if ("adminNote" in body) {
    if (body.adminNote === null) {
      patch.adminNote = null;
    } else if (typeof body.adminNote === "string") {
      const trimmed = body.adminNote.trim();
      patch.adminNote = trimmed ? trimmed.slice(0, 4000) : null;
    }
  }

  if (Object.keys(patch).length === 1) {
    return Response.json({ error: "no_fields" }, { status: 400 });
  }

  const db = getDb();
  const [updated] = await db
    .update(schema.feedback)
    .set(patch)
    .where(eq(schema.feedback.id, id))
    .returning();
  if (!updated) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json({ entry: updated });
}

/** DELETE /api/admin/feedback/[id] — hard-delete (dismiss works for soft). */
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { id } = await params;
  const db = getDb();
  const [deleted] = await db
    .delete(schema.feedback)
    .where(eq(schema.feedback.id, id))
    .returning();
  if (!deleted) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json({ ok: true });
}
