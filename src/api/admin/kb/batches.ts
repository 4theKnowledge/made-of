import { KbBatchCreate } from "@made-of/contract/admin-kb";
import { invalidBody, jsonBody } from "@/lib/kb-evidence";
import { createBatch, listBatches } from "@/lib/kb-proposals/engine";
import { isOpError } from "@/lib/kb-ops/ops";
import { actorFor, batchJson, opErrorResponse } from "./_proposals";

/** GET /api/admin/kb/batches?status=open|all&limit=&before= — proposal
 *  batches (T-0689). `open` (the default): batches with a proposal still to
 *  decide, oldest first, as the /admin/kb inbox lists them; `all`: newest
 *  first, `before` an ISO time for the next page. Contract: KbBatchListResponse. */
export async function GET(req: Request) {
  const { denied } = await actorFor(req);
  if (denied) return denied;
  const url = new URL(req.url);
  const open = url.searchParams.get("status") !== "all";
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));
  return Response.json({ batches: await listBatches({ open, limit, before: url.searchParams.get("before") }) });
}

/** POST /api/admin/kb/batches — start a batch of proposals: a title, the pm
 *  task, a summary (T-0689), and the batches whose new items and sources it
 *  may name (U2, T-0773). Contract: KbBatchCreate in, { batch } out. */
export async function POST(req: Request) {
  const { actor, denied } = await actorFor(req);
  if (denied) return denied;
  const body = await jsonBody(req);
  if (body === null) return Response.json({ error: "invalid_json" }, { status: 400 });
  const parsed = KbBatchCreate.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error);
  const batch = await createBatch(actor, parsed.data);
  if (isOpError(batch)) return opErrorResponse(batch);
  return Response.json({ batch: batchJson(batch) }, { status: 201 });
}
