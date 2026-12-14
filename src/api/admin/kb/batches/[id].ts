import { KbBatchPatch } from "@made-of/contract/admin-kb";
import { invalidBody, jsonBody } from "@/lib/kb-evidence";
import { dependencyStatus, getBatch, updateBatch } from "@/lib/kb-proposals/engine";
import { describeProposals, targetKey } from "@/lib/kb-proposals/describe";
import { isOpError } from "@/lib/kb-ops/ops";
import { actorFor, batchJson, opErrorResponse, proposalJson, UUID } from "../_proposals";

/** GET /api/admin/kb/batches/[id] — a batch with its proposals in apply
 *  order, each target in words, every source cited (T-0689), and the name
 *  of every item a payload names (T-0695).
 *  Contract: KbBatchResponse. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { denied } = await actorFor(req);
  if (denied) return denied;
  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
  const found = await getBatch(id);
  if (!found) return Response.json({ error: "not_found" }, { status: 404 });
  const { targets, sources, items } = await describeProposals(found.proposals);
  return Response.json({
    batch: batchJson(found.batch),
    proposals: found.proposals.map((p) => ({
      ...proposalJson(p),
      view: targets[targetKey(p)] ?? { title: p.target, detail: null, href: null, tile: null },
    })),
    sources,
    items,
    dependencies: await dependencyStatus(id),
  });
}

/** PATCH /api/admin/kb/batches/[id] — its author changes the title,
 *  summary or the batches it depends on while it is not closed (U3, U2;
 *  T-0771, T-0773). Contract: KbBatchPatch in, { batch } out. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, denied } = await actorFor(req);
  if (denied) return denied;
  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
  const body = await jsonBody(req);
  if (body === null) return Response.json({ error: "invalid_json" }, { status: 400 });
  const parsed = KbBatchPatch.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error);
  const batch = await updateBatch(actor, id, parsed.data);
  if (isOpError(batch)) return opErrorResponse(batch);
  return Response.json({ batch: batchJson(batch) });
}
