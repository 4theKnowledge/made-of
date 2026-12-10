/**
 * /api/account/notifications (T-0429): the signed-in player's notification
 * settings. Framework free, so Next and apps/server serve the same handlers
 * (T-0567).
 */

import { limiters, withRateLimit } from "@/api/rate-limit";
import { json, text } from "@/api/respond";
import { isNotificationChannel, isNotificationKind } from "@/lib/notifications/kinds";
import { getPrefs, setPref } from "@/lib/notifications/prefs";
import { sessionUserId } from "@/lib/request-session";

/** The signed-in player's notification settings. */
export async function GET(req: Request): Promise<Response> {
  const userId = await sessionUserId(req.headers);
  if (!userId) return text("Unauthorized", 401);
  return json({ prefs: await getPrefs(userId) });
}

/** Store an explicit on/off choice for one kind + channel. */
export async function PUT(req: Request): Promise<Response> {
  const userId = await sessionUserId(req.headers);
  if (!userId) return text("Unauthorized", 401);
  return withRateLimit(req, limiters.notifications, `user:${userId}`, async () => {
    let body: { kind?: unknown; channel?: unknown; enabled?: unknown };
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    if (!isNotificationKind(body.kind) || !isNotificationChannel(body.channel)) {
      return json({ error: "Unknown kind or channel" }, 400);
    }
    if (typeof body.enabled !== "boolean") {
      return json({ error: "enabled must be a boolean" }, 400);
    }
    await setPref(userId, body.kind, body.channel, body.enabled);
    return json({ prefs: await getPrefs(userId) });
  });
}
