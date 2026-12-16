import { and, asc, desc, eq, ilike, or } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";
import { slug } from "@/data/load";
import { itemIdForSlug } from "@/data/rows";
import { topKindError } from "@/lib/kb-ops/spec";
import type { ItemStatus, Tier, ItemKind } from "@/db/schema";

/** GET /api/admin/items?q=...&status=...&tier=...&limit=... — list items. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;

  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim().toLowerCase() ?? "";
  const status = url.searchParams.get("status") as ItemStatus | null;
  const tier = url.searchParams.get("tier") as Tier | null;
  const limit = Math.min(200, Number(url.searchParams.get("limit") ?? 100));

  const db = getDb();
  const conds = [];
  if (q) {
    conds.push(
      or(
        ilike(schema.items.name, `%${q}%`),
        ilike(schema.items.slug, `%${q}%`),
      ),
    );
  }
  if (status) conds.push(eq(schema.items.status, status));
  if (tier) conds.push(eq(schema.items.tier, tier));

  const rows = await db
    .select({
      id: schema.items.id,
      name: schema.items.name,
      tier: schema.items.tier,
      kind: schema.items.kind,
      // The sub-kind's label for the app's list rows (T-0815).
      subkindLabel: schema.kinds.label,
      status: schema.items.status,
      isCanary: schema.items.isCanary,
      isCombineExcluded: schema.items.isCombineExcluded,
      updatedAt: schema.items.updatedAt,
    })
    .from(schema.items)
    .leftJoin(schema.kinds, eq(schema.kinds.code, schema.items.subkind))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(schema.items.updatedAt), asc(schema.items.id))
    .limit(limit);

  return Response.json({ items: rows });
}

/** POST /api/admin/items — create a new draft item.
 *  Body: { name, tier, kind, firstAppeared?, symbol?, fact?, tags? } */
export async function POST(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const tier = body.tier as Tier | undefined;
  const kind = body.kind as ItemKind | undefined;
  if (!name) return Response.json({ error: "name_required" }, { status: 400 });
  if (!tier) return Response.json({ error: "tier_required" }, { status: 400 });
  if (!kind) return Response.json({ error: "kind_required" }, { status: 400 });
  const badKind = await topKindError(getDb(), kind);
  if (badKind) return Response.json({ error: badKind.error, message: badKind.message }, { status: badKind.status });

  const itemSlug = slug(name);
  if (!itemSlug) return Response.json({ error: "bad_slug" }, { status: 400 });

  const db = getDb();
  // Item ids are UUIDv5s of the slug (T-0684), like seeded items: a reseed
  // keys on them, and a random id is what the T-0365 prune once wiped.
  const id = itemIdForSlug(itemSlug);
  const existing = await db
    .select({ id: schema.items.id })
    .from(schema.items)
    .where(or(eq(schema.items.slug, itemSlug), eq(schema.items.id, id)))
    .limit(1);
  if (existing.length) {
    return Response.json(
      { error: "already_exists", slug: itemSlug },
      { status: 409 },
    );
  }

  const [inserted] = await db
    .insert(schema.items)
    .values({
      id,
      slug: itemSlug,
      name: name.toLowerCase(),
      tier,
      kind,
      firstAppeared: (body.firstAppeared as string | null) ?? null,
      firstAppearedYa: null,
      symbol: (body.symbol as string | null) ?? null,
      fact: (body.fact as string | undefined) ?? "",
      status: "draft",
      isCanary: false,
      tags: Array.isArray(body.tags) ? (body.tags as string[]) : [],
    })
    .returning({ id: schema.items.id });

  return Response.json({ id: inserted.id, slug: itemSlug }, { status: 201 });
}
