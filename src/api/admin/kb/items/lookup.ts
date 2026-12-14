import { and, eq, inArray, or } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { itemIdForSlug } from "@/data/rows";
import { requireAdminFor } from "@/lib/admin-guard";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_REFS = 100;

/** GET /api/admin/kb/items/lookup?refs=a,b,c&theme= — many items by slug or
 *  id in one call (U7, T-0771): each one's status, whether it is a member
 *  of `theme`, and the open proposal that would add it. For checking a
 *  batch's parts before filing. Contract: KbItemLookupResponse. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const p = new URL(req.url).searchParams;
  const refs = [...new Set((p.get("refs") ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean))];
  if (!refs.length || refs.length > MAX_REFS || refs.some((r) => r.length > 120)) {
    return Response.json({ error: "invalid_refs", message: `name 1 to ${MAX_REFS} item slugs or ids` }, { status: 400 });
  }
  const theme = p.get("theme")?.trim() || null;
  const ids = refs.map((r) => (UUID.test(r) ? r : itemIdForSlug(r)));
  const db = getDb();
  const rows = await db
    .select({ id: schema.items.id, slug: schema.items.slug, name: schema.items.name, status: schema.items.status })
    .from(schema.items)
    .where(or(inArray(schema.items.id, ids), inArray(schema.items.slug, refs)));
  const members = theme
    ? new Set(
        (
          await db
            .select({ id: schema.itemCombineThemes.itemId })
            .from(schema.itemCombineThemes)
            .where(and(eq(schema.itemCombineThemes.themeCode, theme), inArray(schema.itemCombineThemes.itemId, rows.map((r) => r.id).concat(ids))))
        ).map((r) => r.id),
      )
    : null;
  const k = schema.kbProposals;
  const proposals = await db
    .select({ target: k.target, batchId: k.batchId, proposalId: k.id, status: k.status })
    .from(k)
    .where(and(eq(k.op, "item.add"), inArray(k.status, ["open", "stale", "failed"]), inArray(k.target, refs.filter((r) => !UUID.test(r)))));
  const items = refs.map((ref, i) => {
    const row = rows.find((r) => r.id === ids[i] || r.slug === ref) ?? null;
    const proposal = proposals.find((x) => x.target === ref) ?? null;
    return {
      ref,
      id: row?.id ?? null,
      slug: row?.slug ?? null,
      name: row?.name ?? null,
      status: row?.status ?? null,
      inTheme: members && row ? members.has(row.id) : null,
      proposed: proposal ? { batchId: proposal.batchId, proposalId: proposal.proposalId, status: proposal.status } : null,
    };
  });
  return Response.json({ theme, items });
}
