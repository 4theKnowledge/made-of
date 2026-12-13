import { requireAdminFor } from "@/lib/admin-guard";
import { auditTrends } from "@/lib/kb-proposals/audit-trend";

/** GET /api/admin/kb/audit-trends — each KB audit's finding count today,
 *  by finding, and the change over a week (T-0741: the app's Audits, as
 *  the web cockpit's tab). Like the web view, a read records today's
 *  totals. Signed-in admins only: not on the token scope list. Contract:
 *  KbAuditTrendsResponse. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  return Response.json({ trends: await auditTrends() }, { headers: { "cache-control": "no-store" } });
}
