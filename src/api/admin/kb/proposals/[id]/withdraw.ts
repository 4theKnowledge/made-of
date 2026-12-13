import { withdrawProposal } from "@/lib/kb-proposals/engine";
import { isOpError } from "@/lib/kb-ops/ops";
import { actorFor, opErrorResponse, proposalJson } from "../../_proposals";

/** POST /api/admin/kb/proposals/[id]/withdraw — withdraw an open, stale or
 *  failed proposal; only the client that filed it (T-0689). Contract:
 *  KbProposalResponse. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, denied } = await actorFor(req);
  if (denied) return denied;
  const { id } = await params;
  const done = await withdrawProposal(actor, id);
  if (isOpError(done)) return opErrorResponse(done);
  return Response.json({ proposal: proposalJson(done) });
}
