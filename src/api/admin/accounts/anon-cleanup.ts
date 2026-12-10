import { requireAdminFor } from "@/lib/admin-guard";
import { runAnonCleanup } from "@/lib/anon-cleanup";

/**
 * POST /api/admin/accounts/anon-cleanup — run the anonymous-account
 * clean-up by hand (T-0589), from /admin/debug. A dry run unless `?live=1`;
 * a live run still deletes only when ANON_CLEANUP_ENABLED=1 on the server
 * (the response's `mode` says which happened). The cron runs the same job
 * through /api/internal/accounts/anon-cleanup.
 */
export async function POST(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const live = new URL(req.url).searchParams.get("live") === "1";
  try {
    const r = await runAnonCleanup({ dryRun: !live });
    console.log(`[admin/accounts/anon-cleanup] ${JSON.stringify({ ...r, sample: r.sample.length })}`);
    return Response.json({ ok: true, ...r });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[admin/accounts/anon-cleanup] ${msg}`);
    return Response.json({ error: "cleanup_failed", message: msg }, { status: 500 });
  }
}
