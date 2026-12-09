import { NextResponse, type NextRequest } from "next/server";
import { getLiveSnapshot } from "@/graph/live";
import { isValidCode } from "@/graph/codes";
import { limiters, visitorKey, withRateLimit } from "@/api/rate-limit";
import { linkDayFor } from "@/graph/link-puzzle";
import { finishRun } from "@/graph/link-runs";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/link/daily/finish (T-0471)
 * body: { day, path: [code, ...] }  (the final route, start to goal)
 * returns: { result } | { error }
 *
 * Signed-in only. The server re-checks every step and ranks on its own
 * move and hint tally, so the result can't be talked down by the client.
 */
export async function POST(req: NextRequest) {
  return withRateLimit(req, limiters.dailyMove, visitorKey(req), async () => {
    const uid = (await getSession())?.user?.id;
    if (!uid) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

    const body = (await req.json().catch(() => null)) as
      | { day?: unknown; path?: unknown }
      | null;
    const day = linkDayFor(body?.day);
    if (!body?.day || !day.ok) {
      return NextResponse.json({ error: "closed_day" }, { status: 400 });
    }
    const path = body.path;
    if (
      !Array.isArray(path) ||
      path.length < 2 ||
      path.length > 200 ||
      !path.every((c) => typeof c === "string" && isValidCode(c))
    ) {
      return NextResponse.json({ error: "bad_request" }, { status: 400 });
    }

    const live = await getLiveSnapshot();
    const out = await finishRun(live, uid, day.day, path as string[]);
    if (!out.ok) return NextResponse.json({ error: out.error }, { status: 422 });
    return NextResponse.json({ result: out.result });
  }) as Promise<Response>;
}
