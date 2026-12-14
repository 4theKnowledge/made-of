import { getLiveSnapshot } from "@/graph/live";
import { topUpActiveDaily } from "@/combine/daily-schedule-db";
import { pruneBundles } from "@/combine/bundle-pin";

/** Internal endpoint: keep the active daily's schedule filled for the
 *  next 30 days (today included), backfilling any holes. Called by a
 *  Railway cron job once a day. Idempotent: existing rows are never
 *  touched, and a run with nothing missing writes nothing.
 *
 *  Auth: the request must carry `x-cron-secret: $CRON_SECRET`. If the
 *  secret env var isn't configured, the endpoint 500s rather than opening
 *  up.
 *
 *  If the theme has never had its difficulty measured, this request waits
 *  for that (a few minutes) before building.
 *
 *  The same nightly call prunes pinned run bundles no active run holds
 *  (T-0767, bundle-pin.ts). A prune failure is logged and never fails the
 *  schedule. */
export async function POST(req: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return Response.json(
      { error: "cron_secret_unset", message: "CRON_SECRET env var is not set on the server" },
      { status: 500 },
    );
  }
  const got = req.headers.get("x-cron-secret");
  if (got !== expected) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const pruned = await pruneBundles().catch((err) => {
    console.error("[combine-dailies/extend] bundle prune failed:", err);
    return null;
  });
  if (pruned) console.log(`[combine-dailies/extend] pruned ${pruned} unused run bundle(s)`);

  try {
    const live = await getLiveSnapshot();
    const r = await topUpActiveDaily(live.snapshot);
    if (!r) return Response.json({ ok: true, themeCode: null, written: 0, failed: [] });
    if (r.failed.length) {
      console.warn(
        `[combine-dailies/extend] ${r.failed.length} day(s) unsolved: ${r.failed.map((f) => f.day).join(", ")}`,
      );
    }
    return Response.json({
      ok: true,
      themeCode: r.themeCode,
      written: r.written.length,
      failed: r.failed,
      difficultyFresh: r.difficultyFresh,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json({ error: "schedule_failed", message: msg }, { status: 500 });
  }
}
