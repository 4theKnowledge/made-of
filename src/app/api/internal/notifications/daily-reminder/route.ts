import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { runDailyReminders } from "@/lib/notifications/daily-reminder";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Internal endpoint: send due daily reminders (T-0432). Called hourly by
 *  a Railway cron job with `x-cron-secret: $CRON_SECRET`, like
 *  /api/internal/combine-dailies/extend. `?dryRun=1` reports who would get
 *  one without sending. Sending also needs DAILY_REMINDER_EMAIL_ENABLED=1;
 *  without it every run is a dry run. */
export async function POST(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json(
      { error: "cron_secret_unset", message: "CRON_SECRET env var is not set on the server" },
      { status: 500 },
    );
  }
  const got = Buffer.from(req.headers.get("x-cron-secret") ?? "");
  const want = Buffer.from(expected);
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const dryRun = req.nextUrl.searchParams.get("dryRun") === "1";
    const r = await runDailyReminders({ dryRun });
    console.log(`[notifications/daily-reminder] ${JSON.stringify(r)}`);
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[notifications/daily-reminder] ${msg}`);
    return NextResponse.json({ error: "reminder_failed", message: msg }, { status: 500 });
  }
}
