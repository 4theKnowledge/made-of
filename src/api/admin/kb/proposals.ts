import { KbProposalStatus } from "@made-of/contract/admin-kb";
import { listProposals } from "@/lib/kb-proposals/engine";
import { actorFor, proposalJson, UUID } from "./_proposals";

/** GET /api/admin/kb/proposals?status=a,b&batch=&op=&target=&limit=&cursor=
 *  — proposals newest first (T-0689). An agent reads rejected ones for
 *  their notes, and stale or failed ones to revise. `cursor` is the last
 *  row's updatedAt. Contract: KbProposalListResponse. */
export async function GET(req: Request) {
  const { denied } = await actorFor(req);
  if (denied) return denied;
  const url = new URL(req.url);
  const statusRaw = url.searchParams.get("status");
  const status = statusRaw ? statusRaw.split(",").map((s) => KbProposalStatus.safeParse(s.trim())) : [];
  if (status.some((s) => !s.success)) return Response.json({ error: "bad_status" }, { status: 400 });
  const batch = url.searchParams.get("batch");
  if (batch && !UUID.test(batch)) return Response.json({ error: "bad_batch" }, { status: 400 });
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));
  const rows = await listProposals({
    status: status.map((s) => s.data!),
    batchId: batch ?? undefined,
    op: url.searchParams.get("op") ?? undefined,
    target: url.searchParams.get("target") ?? undefined,
    limit,
    before: url.searchParams.get("cursor"),
  });
  return Response.json({
    proposals: rows.map(proposalJson),
    cursor: rows.length === limit ? rows[rows.length - 1].updatedAt.toISOString() : null,
  });
}
