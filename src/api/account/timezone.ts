/**
 * POST /api/account/timezone (T-0429): record the browser's IANA timezone
 * so reminders land at a sensible local time. The client only calls this
 * when the zone changes. Framework free, so Next and apps/server serve the
 * same handler (T-0567).
 */

import { limiters, withRateLimit } from "@/api/rate-limit";
import { json, text } from "@/api/respond";
import { setTimezone } from "@/lib/notifications/prefs";
import { isValidTimeZone } from "@/lib/notifications/timing";
import { sessionUserId } from "@/lib/request-session";

export async function POST(req: Request): Promise<Response> {
  const userId = await sessionUserId(req.headers);
  if (!userId) return text("Unauthorized", 401);
  return withRateLimit(req, limiters.notifications, `user:${userId}`, async () => {
    let body: { timezone?: unknown };
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    const tz = typeof body.timezone === "string" ? body.timezone.trim() : "";
    if (!isValidTimeZone(tz)) {
      return json({ error: "Invalid timezone" }, 400);
    }
    await setTimezone(userId, tz);
    return json({ ok: true });
  });
}
