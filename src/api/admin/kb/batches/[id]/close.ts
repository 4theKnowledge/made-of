import { closeBatch } from "@/lib/kb-proposals/engine";
import { isOpError } from "@/lib/kb-ops/ops";
import { actorFor, batchJson, opErrorResponse, UUID } from "../../_proposals";

/** POST /api/admin/kb/batches/[id]/close — close a batch (U3, T-0771): its
 *  proposals still to decide are withdrawn and it takes no more. Its author
 *  may, and so may a signed-in admin. Applied and rejected proposals stay.
 *  Contract: KbBatchCloseResponse. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, denied } = await actorFor(req);
  if (denied) return denied;
  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
  const closed = await closeBatch(actor, id);
  if (isOpError(closed)) return opErrorResponse(closed);
  return Response.json({ batch: batchJson(closed.batch), withdrawn: closed.withdrawn });
}
