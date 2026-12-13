import { KbReject } from "@made-of/contract/admin-kb";
import { invalidBody, jsonBody } from "@/lib/kb-evidence";
import { rejectProposals } from "@/lib/kb-proposals/engine";
import { isOpError } from "@/lib/kb-ops/ops";
import { actorFor, opErrorResponse, UUID } from "../../_proposals";

/** POST /api/admin/kb/batches/[id]/reject — reject proposals with a note
 *  the agent reads (T-0689). Contract: KbReject in, `{ rejected: id[] }` out. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, denied } = await actorFor(req);
  if (denied) return denied;
  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
  const body = await jsonBody(req);
  if (body === null) return Response.json({ error: "invalid_json" }, { status: 400 });
  const parsed = KbReject.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error);
  const result = await rejectProposals(actor, id, parsed.data.proposals, parsed.data.note);
  if (isOpError(result)) return opErrorResponse(result);
  return Response.json(result);
}
