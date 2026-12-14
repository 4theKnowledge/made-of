import { previewImpact } from "@/lib/kb-proposals/engine";
import { isOpError } from "@/lib/kb-ops/ops";
import { actorFor, opErrorResponse, UUID } from "../../_proposals";

/** GET /api/admin/kb/batches/[id]/impact?ids=a,b — the play-impact report
 *  for the batch's open proposals, or the named ones (T-0695, playbook
 *  5.7): applied in a transaction that is always rolled back, so it writes
 *  nothing. Batches it depends on that are still open are applied first
 *  (U2, T-0773). Says which would apply, go stale or fail, and what that does to
 *  themes, runs, completion, the Combine daily and the Daily link. Its
 *  `key` is what approval names when the report has warnings. Contract:
 *  KbImpactResponse. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, denied } = await actorFor(req);
  if (denied) return denied;
  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
  const raw = new URL(req.url).searchParams.get("ids");
  const ids = raw ? raw.split(",").filter((x) => UUID.test(x)) : undefined;
  if (raw && !ids?.length) return Response.json({ error: "invalid_ids" }, { status: 400 });
  const result = await previewImpact(actor, [id], ids);
  if (isOpError(result)) return opErrorResponse(result);
  return Response.json(result);
}
