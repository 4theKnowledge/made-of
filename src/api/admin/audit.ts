import { requireAdminFor } from "@/lib/admin-guard";
import { listAdminAudit } from "@/lib/admin-audit";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/**
 * GET /api/admin/audit?before=<id>&limit=<n>: the admin audit log, newest
 * first (T-0603, runbook Phase 4b step 3). Keyset paginated on the row id:
 * pass the response's `nextBefore` as `before` for the next page (null when
 * there are no more). Schema: @made-of/contract/admin-audit.
 */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;

  const url = new URL(req.url);
  const beforeRaw = url.searchParams.get("before");
  const before = beforeRaw === null ? null : Number(beforeRaw);
  if (before !== null && (!Number.isSafeInteger(before) || before < 1)) {
    return Response.json({ error: "invalid_before" }, { status: 400 });
  }
  const limitRaw = Number(url.searchParams.get("limit") ?? DEFAULT_LIMIT);
  const limit = Number.isInteger(limitRaw) ? Math.min(Math.max(limitRaw, 1), MAX_LIMIT) : DEFAULT_LIMIT;

  return Response.json(await listAdminAudit({ before, limit }), {
    headers: { "cache-control": "private, no-store" },
  });
}
