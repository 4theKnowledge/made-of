import { and, asc, eq, gt, ilike, inArray, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";

const TIERS = new Set(["F", "N", "M", "C", "P", "S"]);
const STATUSES = new Set(["draft", "review", "live"]);

/** GET /api/admin/kb/items?q=&tier=&kind=&status=&theme=&cursor=&limit= —
 *  item search for the KB MCP (T-0687): id, slug, name, tier, kind, status
 *  and flags, by name, at most 50 a page. `q` matches name or slug; `theme`
 *  keeps members of that Combine theme. The cursor is the last name seen.
 *  Contract: KbItemSearchResponse. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const p = new URL(req.url).searchParams;
  const q = (p.get("q") ?? "").trim().toLowerCase().slice(0, 100);
  const tier = p.get("tier");
  const kind = p.get("kind");
  const status = p.get("status");
  const theme = p.get("theme");
  const cursor = p.get("cursor");
  const limit = Math.min(50, Math.max(1, Number(p.get("limit")) || 50));

  const conds = [];
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(or(ilike(schema.items.name, like), ilike(schema.items.slug, like)));
  }
  if (tier && TIERS.has(tier)) conds.push(eq(schema.items.tier, tier as "F"));
  if (kind) conds.push(eq(schema.items.kind, kind));
  if (status && STATUSES.has(status)) conds.push(eq(schema.items.status, status as "live"));
  if (theme) {
    conds.push(
      inArray(
        schema.items.id,
        getDb()
          .select({ id: schema.itemCombineThemes.itemId })
          .from(schema.itemCombineThemes)
          .where(eq(schema.itemCombineThemes.themeCode, theme)),
      ),
    );
  }
  if (cursor) conds.push(gt(schema.items.name, cursor));

  const rows = await getDb()
    .select({
      id: schema.items.id,
      slug: schema.items.slug,
      name: schema.items.name,
      tier: schema.items.tier,
      kind: schema.items.kind,
      status: schema.items.status,
      isCanary: schema.items.isCanary,
      isCombineExcluded: schema.items.isCombineExcluded,
      recipes: sql<number>`(select count(*)::int from recipes r where r.item_id = "items"."id")`,
    })
    .from(schema.items)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(schema.items.name))
    .limit(limit + 1);
  const more = rows.length > limit;
  const items = rows.slice(0, limit);
  return Response.json({ items, cursor: more ? items[items.length - 1].name : null });
}
