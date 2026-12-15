import { and, asc, eq, gt, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";

const TIERS = new Set(["F", "N", "M", "C", "P", "S"]);
const STATUSES = new Set(["draft", "review", "live"]);

/** GET /api/admin/kb/items?q=&tier=&kind=&subkind=&status=&theme=&proposed=1&cursor=&limit= —
 *  item search for the KB MCP (T-0687): id, slug, name, tier, kind, status
 *  and flags, by name, at most 50 a page. `q` matches name or slug; `theme`
 *  keeps members of that Combine theme. The cursor is the last name seen.
 *  `proposed=1` adds the items open proposals would add that match `q`.
 *  Contract: KbItemSearchResponse. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const p = new URL(req.url).searchParams;
  const q = (p.get("q") ?? "").trim().toLowerCase().slice(0, 100);
  const tier = p.get("tier");
  const kind = p.get("kind");
  const subkind = p.get("subkind");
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
  // "none" lists the items of `kind` still without a sub-kind (T-0802).
  if (subkind) conds.push(subkind === "none" ? isNull(schema.items.subkind) : eq(schema.items.subkind, subkind));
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
      subkind: schema.items.subkind,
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
  // Items open proposals would add (U6, T-0771): the duplicate check
  // covers other agents' batches too. First page only.
  const proposed = q && p.get("proposed") === "1" && !cursor ? await proposedItems(q) : undefined;
  return Response.json({ items, cursor: more ? items[items.length - 1].name : null, ...(proposed ? { proposed } : {}) });
}

/** Open `item.add` proposals whose name or slug contains `q`. */
async function proposedItems(q: string) {
  const k = schema.kbProposals;
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await getDb()
    .select({ slug: k.target, name: sql<string>`${k.payload}->>'name'`, batchId: k.batchId, proposalId: k.id, status: k.status })
    .from(k)
    .where(and(eq(k.op, "item.add"), inArray(k.status, ["open", "stale", "failed"]), or(ilike(k.target, like), sql`${k.payload}->>'name' ilike ${like}`)))
    .orderBy(asc(k.target))
    .limit(50);
  return rows;
}
