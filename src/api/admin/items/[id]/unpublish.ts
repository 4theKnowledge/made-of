import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";
import { reloadSnapshot } from "@/graph/live";
import { invalidateRunsForItems } from "@/combine/run-store";

/** POST /api/admin/items/[id]/unpublish — flip to 'draft' so it drops out of
 *  the live snapshot on the next reload. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { id } = await params;

  const db = getDb();
  const [updated] = await db
    .update(schema.items)
    .set({ status: "draft", updatedAt: new Date() })
    .where(eq(schema.items.id, id))
    .returning();
  if (!updated) return Response.json({ error: "not_found" }, { status: 404 });

  const snap = await reloadSnapshot();
  const invalidatedRuns = await invalidateRunsForItems([id]);
  return Response.json({ item: updated, snapshotVersion: snap.version, invalidatedRuns });
}
