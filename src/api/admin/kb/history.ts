import { requireAdminFor } from "@/lib/admin-guard";
import { loadHistory } from "@/lib/kb-proposals/views";

/** GET /api/admin/kb/history?limit= — decided proposals (applied, rejected,
 *  withdrawn), newest first, each with its target in words and whether it
 *  can be reverted, plus the sources and item names they cite (T-0741: the
 *  app's History, the web cockpit's same rows). Signed-in admins only: not
 *  on the token scope list. Contract: KbHistoryResponse. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const limit = Math.min(200, Math.max(1, Number(new URL(req.url).searchParams.get("limit")) || 100));
  return Response.json(await loadHistory(limit), { headers: { "cache-control": "no-store" } });
}
