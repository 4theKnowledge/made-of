import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";
import { reloadSnapshot } from "@/graph/live";
import { EvidenceCreate } from "@made-of/contract/admin-kb";
import {
  invalidBody,
  jsonBody,
  loadEvidence,
  insertEvidence,
  resolveSourceCodes,
} from "@/lib/kb-evidence";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET /api/admin/links/[id]/evidence — the link, both ends and its
 *  evidence with sources (T-0683). Contract: LinkEvidenceResponse. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });

  const db = getDb();
  const [link] = await db.select().from(schema.links).where(eq(schema.links.id, id)).limit(1);
  if (!link) return Response.json({ error: "not_found" }, { status: 404 });

  let fromId = link.itemId;
  if (link.recipeId) {
    const [r] = await db
      .select({ itemId: schema.recipes.itemId })
      .from(schema.recipes)
      .where(eq(schema.recipes.id, link.recipeId))
      .limit(1);
    fromId = r?.itemId ?? null;
  }
  const ends = await db
    .select({ id: schema.items.id, slug: schema.items.slug, name: schema.items.name, status: schema.items.status })
    .from(schema.items)
    .where(sql`${schema.items.id} in (${link.targetItemId}, ${fromId ?? link.targetItemId})`);
  const byId = new Map(ends.map((e) => [e.id, e]));
  const from = fromId ? byId.get(fromId) : undefined;
  const to = byId.get(link.targetItemId);
  if (!from || !to) return Response.json({ error: "not_found" }, { status: 404 });

  return Response.json({
    link: {
      id: link.id,
      type: link.type,
      confidence: link.confidence,
      note: link.note,
      isCanary: link.isCanary,
      recipeId: link.recipeId,
      from,
      to,
    },
    evidence: await loadEvidence(db, { linkId: id }),
  });
}

/** POST /api/admin/links/[id]/evidence — add an evidence entry citing
 *  existing sources (T-0683). Class N: reloads the snapshot (a link's
 *  `hasEvidence` can change) and ends no run. Contract: EvidenceCreate in,
 *  EvidenceResponse out. A canary link takes no evidence (KB content rules 6). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });

  const body = await jsonBody(req);
  if (body === null) return Response.json({ error: "invalid_json" }, { status: 400 });
  const parsed = EvidenceCreate.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error);
  const input = parsed.data;

  const db = getDb();
  const [link] = await db
    .select({ id: schema.links.id, isCanary: schema.links.isCanary })
    .from(schema.links)
    .where(eq(schema.links.id, id))
    .limit(1);
  if (!link) return Response.json({ error: "not_found" }, { status: 404 });
  if (link.isCanary) return Response.json({ error: "canary_link" }, { status: 409 });

  const { ids: sourceIds, missing } = await resolveSourceCodes(db, input.sources);
  if (missing.length) return Response.json({ error: "unknown_source", missing }, { status: 400 });

  const evidenceId = await db.transaction((tx) => insertEvidence(tx, id, input, sourceIds));

  await reloadSnapshot();
  const [evidence] = await loadEvidence(db, { ids: [evidenceId] });
  return Response.json({ evidence, invalidatedRuns: 0 }, { status: 201 });
}
