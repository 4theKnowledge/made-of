import { KbProposalCreate } from "@made-of/contract/admin-kb";
import { invalidBody, jsonBody } from "@/lib/kb-evidence";
import { fileProposal, roomLeft } from "@/lib/kb-proposals/engine";
import { isOpError } from "@/lib/kb-ops/ops";
import { actorFor, opErrorResponse, proposalJson, UUID } from "../../_proposals";

/** POST /api/admin/kb/batches/[id]/proposals — file a proposal (T-0689).
 *  Nothing is written to the knowledge base: the op checks the payload
 *  (target exists, sources exist, it changes something) and records the
 *  values it would replace. Contract: KbProposalCreate in,
 *  KbProposalResponse out (with `room`); 400/404/409 with `{ error, message }`. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, denied } = await actorFor(req);
  if (denied) return denied;
  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
  const body = await jsonBody(req);
  if (body === null) return Response.json({ error: "invalid_json" }, { status: 400 });
  const parsed = KbProposalCreate.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error);
  const filed = await fileProposal(actor, id, parsed.data);
  if (isOpError(filed)) return opErrorResponse(filed);
  // How many more the batch takes (U4, T-0771), so agents plan the split.
  return Response.json({ proposal: proposalJson(filed), room: await roomLeft(id) }, { status: 201 });
}
