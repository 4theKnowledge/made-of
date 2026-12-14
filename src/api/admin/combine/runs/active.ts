import { requireAdminFor } from "@/lib/admin-guard";
import { listActiveCombineRuns } from "@/lib/admin-combine-runs";

/** GET /api/admin/combine/runs/active: every active Combine run, with the
 *  content it plays on against what's live (T-0775). Read-only, admin-only;
 *  players by handle only. Schema: `AdminActiveRuns` in @made-of/contract. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  return Response.json({ runs: await listActiveCombineRuns() }, { headers: { "cache-control": "no-store" } });
}
