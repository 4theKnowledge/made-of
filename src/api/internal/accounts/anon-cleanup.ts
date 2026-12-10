import { timingSafeEqual } from "node:crypto";
import { runAnonCleanup } from "@/lib/anon-cleanup";

/** Internal endpoint: delete anonymous accounts idle for 12 months with no
 *  purchase (T-0589). Called daily by a Railway cron job with
 *  `x-cron-secret: $CRON_SECRET`, like the other /api/internal routes.
 *  `?dryRun=1` reports who would go without deleting. Deleting also needs
 *  ANON_CLEANUP_ENABLED=1; without it every run is a dry run. */
export async function POST(req: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return Response.json(
      { error: "cron_secret_unset", message: "CRON_SECRET env var is not set on the server" },
      { status: 500 },
    );
  }
  const got = Buffer.from(req.headers.get("x-cron-secret") ?? "");
  const want = Buffer.from(expected);
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const dryRun = new URL(req.url).searchParams.get("dryRun") === "1";
    const r = await runAnonCleanup({ dryRun });
    // The sample can be long; the cron log gets the counts.
    console.log(`[accounts/anon-cleanup] ${JSON.stringify({ ...r, sample: r.sample.length })}`);
    return Response.json({ ok: true, ...r });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[accounts/anon-cleanup] ${msg}`);
    return Response.json({ error: "cleanup_failed", message: msg }, { status: 500 });
  }
}
