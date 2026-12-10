import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";
import { normalizeCode } from "@/lib/invites";

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ code: string }> },
) {
  const gate = await requireAdminFor(req);
  if (gate) return gate;
  const { code } = await ctx.params;
  const normalized = normalizeCode(decodeURIComponent(code));
  const db = getDb();
  const deleted = await db
    .delete(schema.codes)
    .where(eq(schema.codes.code, normalized))
    .returning();
  if (deleted.length === 0) {
    return Response.json({ error: "not found" }, { status: 404 });
  }
  return Response.json({ ok: true });
}
