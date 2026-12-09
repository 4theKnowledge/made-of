import { NextResponse, type NextRequest } from "next/server";
import { getLiveSnapshot } from "@/graph/live";
import {
  limiters,
  visitorKey,
  withRateLimit,
} from "@/api/rate-limit";
import { dailyPuzzleFor, linkDayFor } from "@/graph/link-puzzle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/link?day=YYYY-MM-DD: the daily's start, goal and par for an
 *  open day (the caller's local day; omitted means the UTC day). */
export async function GET(req: NextRequest) {
  return withRateLimit(req, limiters.daily, visitorKey(req), async () => {
    const day = linkDayFor(req.nextUrl.searchParams.get("day") ?? undefined);
    if (!day.ok) {
      return NextResponse.json({ error: "closed_day" }, { status: 400 });
    }
    const live = await getLiveSnapshot();
    const puzzle = await dailyPuzzleFor(live, day.day);

    const startNode = live.snapshot.nodes.get(puzzle.startId);
    const goalNode = live.snapshot.nodes.get(puzzle.goalId);
    if (!startNode || !goalNode) {
      return NextResponse.json({ error: "no_puzzle" }, { status: 404 });
    }

    // Opaque codes everywhere — never the slug, never the answer.
    return NextResponse.json({
      date: puzzle.date,
      number: puzzle.n,
      start: {
        code: live.itemCodes.toCode(startNode.slug),
        name: startNode.name,
        tier: startNode.tier,
        kind: startNode.kind,
        symbol: startNode.symbol,
      },
      goal: {
        code: live.itemCodes.toCode(goalNode.slug),
        name: goalNode.name,
        tier: goalNode.tier,
        kind: goalNode.kind,
        symbol: goalNode.symbol,
      },
      par: puzzle.par,
    });
  }) as Promise<Response>;
}
