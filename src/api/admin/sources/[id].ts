import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";
import { SourcePatch } from "@made-of/contract/admin-kb";
import { invalidBody, jsonBody, loadSource } from "@/lib/kb-evidence";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** PATCH /api/admin/sources/[id] — fix a source's details, such as a
 *  broken url (T-0683). Class N. The code never changes. Contract:
 *  SourcePatch in, SourceResponse out. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });

  const body = await jsonBody(req);
  if (body === null) return Response.json({ error: "invalid_json" }, { status: 400 });
  const parsed = SourcePatch.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error);

  const db = getDb();
  const [row] = await db
    .update(schema.sources)
    .set(parsed.data)
    .where(eq(schema.sources.id, id))
    .returning({ id: schema.sources.id });
  if (!row) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json({ source: await loadSource(db, id) });
}
