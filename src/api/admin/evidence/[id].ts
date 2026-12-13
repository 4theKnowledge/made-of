import { getDb } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";
import { EvidencePatch } from "@made-of/contract/admin-kb";
import {
  invalidBody,
  jsonBody,
  loadEvidence,
  resolveSourceCodes,
  updateEvidence,
} from "@/lib/kb-evidence";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** PATCH /api/admin/evidence/[id] — edit an evidence entry's type, stance,
 *  summary or source list (T-0683). Class N: no snapshot change (the link
 *  keeps its evidence) and no run ends. Contract: EvidencePatch in,
 *  EvidenceResponse out. There is no delete: correct the entry, or add a
 *  `contradicts` one. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });

  const body = await jsonBody(req);
  if (body === null) return Response.json({ error: "invalid_json" }, { status: 400 });
  const parsed = EvidencePatch.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error);
  const { sources, ...fields } = parsed.data;

  const db = getDb();
  let sourceIds: string[] | null = null;
  if (sources) {
    const resolved = await resolveSourceCodes(db, sources);
    if (resolved.missing.length) {
      return Response.json({ error: "unknown_source", missing: resolved.missing }, { status: 400 });
    }
    sourceIds = resolved.ids;
  }

  const found = await db.transaction((tx) => updateEvidence(tx, id, fields, sourceIds));
  if (!found) return Response.json({ error: "not_found" }, { status: 404 });

  const [evidence] = await loadEvidence(db, { ids: [id] });
  return Response.json({ evidence, invalidatedRuns: 0 });
}
