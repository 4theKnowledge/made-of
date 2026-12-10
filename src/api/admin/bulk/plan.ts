import { requireAdminFor } from "@/lib/admin-guard";
import { buildPlan } from "@/lib/bulk-upload/plan";
import { loadKbIndex } from "@/lib/bulk-upload/load-kb";
import type { BulkPack } from "@/lib/bulk-upload/types";

/** POST /api/admin/bulk/plan — classify a pack against the current KB.
 *  Returns a Plan (issues, item dispositions with default decisions,
 *  counts). The admin reviews it, flips decisions, then calls /apply. */
export async function POST(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;

  let pack: BulkPack;
  try {
    pack = (await req.json()) as BulkPack;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  if (!pack || typeof pack !== "object") {
    return Response.json({ error: "payload_not_object" }, { status: 400 });
  }
  if (!Array.isArray(pack.items)) {
    return Response.json({ error: "items_not_array" }, { status: 400 });
  }
  if (!Array.isArray(pack.evidenceLinks)) {
    return Response.json({ error: "evidenceLinks_not_array" }, { status: 400 });
  }
  if (!pack.sources || typeof pack.sources !== "object") {
    return Response.json({ error: "sources_not_object" }, { status: 400 });
  }

  const kb = await loadKbIndex();
  const plan = buildPlan(pack, kb);

  return Response.json({ ok: true, plan });
}
