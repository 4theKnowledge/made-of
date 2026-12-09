import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/session";
import { limiters, withRateLimit } from "@/api/rate-limit";
import { isNotificationChannel, isNotificationKind } from "@/lib/notifications/kinds";
import { getPrefs, setPref } from "@/lib/notifications/prefs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The signed-in player's notification settings (T-0429). */
export async function GET() {
  const session = await getSession();
  if (!session) return new NextResponse("Unauthorized", { status: 401 });
  return NextResponse.json({ prefs: await getPrefs(session.user.id) });
}

/** Store an explicit on/off choice for one kind + channel. */
export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session) return new NextResponse("Unauthorized", { status: 401 });
  const userId = session.user.id;
  return withRateLimit(req, limiters.notifications, `user:${userId}`, async () => {
    let body: { kind?: unknown; channel?: unknown; enabled?: unknown };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    if (!isNotificationKind(body.kind) || !isNotificationChannel(body.channel)) {
      return NextResponse.json({ error: "Unknown kind or channel" }, { status: 400 });
    }
    if (typeof body.enabled !== "boolean") {
      return NextResponse.json({ error: "enabled must be a boolean" }, { status: 400 });
    }
    await setPref(userId, body.kind, body.channel, body.enabled);
    return NextResponse.json({ prefs: await getPrefs(userId) });
  });
}
