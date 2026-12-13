import { KbApprove } from "@made-of/contract/admin-kb";
import { invalidBody, jsonBody } from "@/lib/kb-evidence";
import { approveProposals } from "@/lib/kb-proposals/engine";
import { isOpError } from "@/lib/kb-ops/ops";
import { actorFor, opErrorResponse, UUID } from "../../_proposals";

/** POST /api/admin/kb/batches/[id]/approve — apply the named proposals, in
 *  batch order, in one transaction (T-0689, playbook 5.5). Each names the
 *  revision the reviewer saw; a revised one refuses the lot (409
 *  `changed`). Per proposal the outcome is `applied`, `stale` (changed
 *  since it was filed) or `failed` (a rule now refuses it). One snapshot
 *  reload; no run ends (class N only). Contract: KbApprove in,
 *  KbApproveResponse out. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, denied } = await actorFor(req);
  if (denied) return denied;
  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
  const body = await jsonBody(req);
  if (body === null) return Response.json({ error: "invalid_json" }, { status: 400 });
  const parsed = KbApprove.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error);
  const result = await approveProposals(actor, id, parsed.data.proposals);
  if (isOpError(result)) return opErrorResponse(result);
  return Response.json(result);
}
