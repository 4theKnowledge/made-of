import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { limiters, visitorKey, withRateLimit } from "@/api/rate-limit";
import { isNotificationChannel, isNotificationKind } from "@/lib/notifications/kinds";
import { setPref } from "@/lib/notifications/prefs";
import { verifyUnsubscribe } from "@/lib/notifications/token";
import { siteBase } from "@/lib/notifications/urls";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Unsubscribe from one notification kind on one channel (T-0431).
 *
 * POST only, with the signed `u`, `k`, `c`, `s` query params. Two callers:
 *   - Mail clients' one-click unsubscribe (RFC 8058): POST with the body
 *     `List-Unsubscribe=One-Click`. Answered with 200.
 *   - The confirm button on /notifications/unsubscribe. Redirected back to
 *     that page with `done=1`.
 * There is deliberately no GET: link scanners follow GETs, and a scanner
 * must never be able to unsubscribe someone.
 */
export async function POST(req: NextRequest) {
  return withRateLimit(req, limiters.notifications, visitorKey(req), async () => {
    const sp = req.nextUrl.searchParams;
    const u = sp.get("u") ?? "";
    const k = sp.get("k") ?? "";
    const c = sp.get("c") ?? "";
    const s = sp.get("s") ?? "";
    if (!isNotificationKind(k) || !isNotificationChannel(c) || !verifyUnsubscribe(u, k, c, s)) {
      return NextResponse.json({ error: "invalid_link" }, { status: 400 });
    }
    const exists = await getDb()
      .select({ id: schema.authUser.id })
      .from(schema.authUser)
      .where(eq(schema.authUser.id, u))
      .limit(1);
    // A deleted account has nothing to unsubscribe; answer as success so
    // the mail client stops asking.
    if (exists.length > 0) await setPref(u, k, c, false);

    const body = await req.text().catch(() => "");
    if (body.includes("List-Unsubscribe=One-Click")) {
      return NextResponse.json({ ok: true });
    }
    const qs = new URLSearchParams({ u, k, c, s, done: "1" }).toString();
    return NextResponse.redirect(`${siteBase()}/notifications/unsubscribe?${qs}`, 303);
  });
}
