import { KbProposalRevise } from "@made-of/contract/admin-kb";
import { invalidBody, jsonBody } from "@/lib/kb-evidence";
import { getProposal, reviseProposal } from "@/lib/kb-proposals/engine";
import { isOpError } from "@/lib/kb-ops/ops";
import { actorFor, opErrorResponse, proposalJson } from "../_proposals";

/** GET /api/admin/kb/proposals/[id] — one proposal (T-0689). Contract:
 *  KbProposalResponse. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { denied } = await actorFor(req);
  if (denied) return denied;
  const { id } = await params;
  const p = await getProposal(id);
  if (!p) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json({ proposal: proposalJson(p) });
}

/** PATCH /api/admin/kb/proposals/[id] — revise an open, stale or failed
 *  proposal: re-checked, its replaced values recaptured, back to open at
 *  the next revision (T-0689). Only the client that filed it (403
 *  `not_yours`). Contract: KbProposalRevise in, KbProposalResponse out. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, denied } = await actorFor(req);
  if (denied) return denied;
  const { id } = await params;
  const body = await jsonBody(req);
  if (body === null) return Response.json({ error: "invalid_json" }, { status: 400 });
  const parsed = KbProposalRevise.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error);
  const revised = await reviseProposal(actor, id, parsed.data);
  if (isOpError(revised)) return opErrorResponse(revised);
  return Response.json({ proposal: proposalJson(revised) });
}
