import { NextResponse, type NextRequest } from "next/server";
import { getLiveSnapshot } from "@/graph/live";
import { topUpActiveDaily } from "@/combine/daily-schedule-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
 *  for that (a few minutes) before building. */
export async function POST(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json(
      { error: "cron_secret_unset", message: "CRON_SECRET env var is not set on the server" },
      { status: 500 },
    );
  }
  const got = req.headers.get("x-cron-secret");
  if (got !== expected) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const live = await getLiveSnapshot();
    const r = await topUpActiveDaily(live.snapshot);
    if (!r) return NextResponse.json({ ok: true, themeCode: null, written: 0, failed: [] });
    if (r.failed.length) {
      console.warn(
        `[combine-dailies/extend] ${r.failed.length} day(s) unsolved: ${r.failed.map((f) => f.day).join(", ")}`,
      );
    }
    return NextResponse.json({
      ok: true,
      themeCode: r.themeCode,
      written: r.written.length,
      failed: r.failed,
      difficultyFresh: r.difficultyFresh,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "schedule_failed", message: msg }, { status: 500 });
  }
}
