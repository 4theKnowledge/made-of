import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/session";
import { limiters, withRateLimit } from "@/api/rate-limit";
import { setTimezone } from "@/lib/notifications/prefs";
import { isValidTimeZone } from "@/lib/notifications/timing";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Record the browser's IANA timezone so reminders land at a sensible
 *  local time (T-0429). The client only calls this when the zone changes. */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return new NextResponse("Unauthorized", { status: 401 });
  const userId = session.user.id;
  return withRateLimit(req, limiters.notifications, `user:${userId}`, async () => {
    let body: { timezone?: unknown };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const tz = typeof body.timezone === "string" ? body.timezone.trim() : "";
    if (!isValidTimeZone(tz)) {
      return NextResponse.json({ error: "Invalid timezone" }, { status: 400 });
    }
    await setTimezone(userId, tz);
    return NextResponse.json({ ok: true });
  });
}
