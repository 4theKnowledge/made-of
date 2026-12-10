import { desc } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";

/** GET /api/admin/feedback — list all feedback, newest first. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.feedback)
    .orderBy(desc(schema.feedback.createdAt));
  return Response.json({ entries: rows });
}
