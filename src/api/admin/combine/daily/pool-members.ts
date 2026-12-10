import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";
import { fetchManifestPool } from "@/combine/daily-schedule-db";

/** Admin lookup: resolve a `combine_themes.code` to its member items,
 *  returning `{ id, name }` pairs sorted by name. Powers the Manifest
 *  admin UI's pool dropdown + pin typeahead (T-0243).
 *
 *  Live items only — matches the schedule-builder's pool resolution so
 *  what the admin picks lines up with what the solver sees. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const pool = new URL(req.url).searchParams.get("pool") ?? "";
  if (!pool) return Response.json({ error: "missing_pool" }, { status: 400 });
  const db = getDb();
  const memberIds = await fetchManifestPool(pool);
  if (memberIds.length === 0) {
    return Response.json({ pool, items: [] });
  }
  const rows = await db
    .select({ id: schema.items.id, name: schema.items.name })
    .from(schema.items)
    .where(
      and(
        inArray(schema.items.id, memberIds),
        eq(schema.items.status, "live"),
      ),
    );
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return Response.json({ pool, items: rows });
}
