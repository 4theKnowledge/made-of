import { getDb } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";
import { SourceCreate } from "@made-of/contract/admin-kb";
import { insertSource, invalidBody, jsonBody, loadSource, searchSources } from "@/lib/kb-evidence";

/** GET /api/admin/sources?q=&limit= — find sources by code, title, authors
 *  or url so citations are reused, not duplicated (T-0683). At most 50.
 *  Contract: SourceSearchResponse. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20));
  return Response.json({ sources: await searchSources(q, limit) });
}

/** POST /api/admin/sources — add a source (T-0683). Class N. A code that
 *  exists is a 409: sources are never overwritten. Contract: SourceCreate
 *  in, SourceResponse out. */
export async function POST(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const body = await jsonBody(req);
  if (body === null) return Response.json({ error: "invalid_json" }, { status: 400 });
  const parsed = SourceCreate.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error);
  const s = parsed.data;

  const db = getDb();
  const id = await insertSource(db, s);
  if (!id) return Response.json({ error: "already_exists", code: s.code }, { status: 409 });
  return Response.json({ source: await loadSource(db, id) }, { status: 201 });
}
