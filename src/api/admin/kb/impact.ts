import { previewImpact } from "@/lib/kb-proposals/engine";
import { isOpError } from "@/lib/kb-ops/ops";
import { actorFor, opErrorResponse, UUID } from "./_proposals";

const MAX_BATCHES = 20;

/** GET /api/admin/kb/impact?batches=a,b,c — the play-impact report for
 *  several batches' open proposals approved together, in the order given
 *  (U11, T-0772): ages, promotes, partners and re-measures of the lot.
 *  Batches they depend on that are still open go first. A dry run like
 *  the per-batch report. Contract: KbImpactResponse. */
export async function GET(req: Request) {
  const { actor, denied } = await actorFor(req);
  if (denied) return denied;
  const raw = new URL(req.url).searchParams.get("batches") ?? "";
  const ids = [...new Set(raw.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean))];
  if (!ids.length || ids.length > MAX_BATCHES || !ids.every((x) => UUID.test(x))) {
    return Response.json({ error: "invalid_batches", message: `name 1 to ${MAX_BATCHES} batch ids` }, { status: 400 });
  }
  const result = await previewImpact(actor, ids);
  if (isOpError(result)) return opErrorResponse(result);
  return Response.json(result);
}
