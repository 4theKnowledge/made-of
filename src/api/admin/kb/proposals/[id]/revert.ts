import { revertProposal } from "@/lib/kb-proposals/engine";
import { isOpError } from "@/lib/kb-ops/ops";
import { actorFor, opErrorResponse, proposalJson } from "../../_proposals";

/** POST /api/admin/kb/proposals/[id]/revert — undo an applied edit: files
 *  the values it replaced as a new proposal and applies it at once, as the
 *  admin's own action (T-0689, playbook 5.6). 409 `changed_since` when the
 *  values moved on, `no_inverse` for additions. Contract: `{ batchId,
 *  proposal }`. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, denied } = await actorFor(req);
  if (denied) return denied;
  const { id } = await params;
  const done = await revertProposal(actor, id);
  if (isOpError(done)) return opErrorResponse(done);
  return Response.json({ batchId: done.batchId, proposal: proposalJson(done.proposal) });
}
