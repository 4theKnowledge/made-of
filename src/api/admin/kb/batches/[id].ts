import { getBatch } from "@/lib/kb-proposals/engine";
import { describeProposals, targetKey } from "@/lib/kb-proposals/describe";
import { actorFor, batchJson, proposalJson, UUID } from "../_proposals";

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
  });
}
