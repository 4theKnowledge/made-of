import { revertProposal } from "@/lib/kb-proposals/engine";
import { isOpError } from "@/lib/kb-ops/ops";
import { actorFor, opErrorResponse, proposalJson } from "../../_proposals";

/** POST /api/admin/kb/proposals/[id]/revert — undo an applied proposal:
 *  files its inverse as a new proposal (T-0689, playbook 5.6). A neutral
 *  one is applied at once, as the admin's own action; a class L or C one is
 *  left open for review with its own impact report (T-0695). 409
 *  `changed_since` when things moved on, `no_inverse` for additions.
 *  Contract: `{ batchId, proposal, applied }`. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, denied } = await actorFor(req);
  if (denied) return denied;
  const { id } = await params;
  const done = await revertProposal(actor, id);
  if (isOpError(done)) return opErrorResponse(done);
  return Response.json({ batchId: done.batchId, proposal: proposalJson(done.proposal), applied: done.applied });
}
