import { NextResponse, type NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { limiters, visitorKey, withRateLimit } from "@/api/rate-limit";
import { isDayKey } from "@made-of/core/combine/daily-window";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Daily leaderboard for Link (T-0473). Top 100 solved runs for a day,
 * ranked by moves (undone ones count), then hints, then time, then who
 * finished first. Given-up runs aren't listed, nor unranked solves (moves
 * the server didn't tally, T-0508; rows from before then have no flag and
 * count as ranked). One row per player: the
 * finish route stores only the first result, so there's nothing to pick.
 * Only public handles leave the server. Same shape and caching rules as
 * the Combine route.
 *
 * GET /api/link/daily/leaderboard?day=YYYY-MM-DD
 */
export async function GET(req: NextRequest) {
  return withRateLimit(req, limiters.search, visitorKey(req), async () => {
    const day = req.nextUrl.searchParams.get("day") ?? "";
    if (!isDayKey(day)) {
      return NextResponse.json({ error: "Invalid day" }, { status: 400 });
    }
    const res = await getDb().execute<{
      handle: string | null;
      moves: number;
      par: number;
      hints: number;
      duration_ms: number | string | null;
    }>(sql`
      SELECT u.handle AS handle,
             COALESCE((p.result->>'moves')::int, 0) AS moves,
             COALESCE((p.result->>'par')::int, 0) AS par,
             COALESCE((p.result->>'hints')::int, 0) AS hints,
             (p.result->>'durationMs')::bigint AS duration_ms
      FROM progress p
      INNER JOIN "user" u ON u.id = p.user_id
      WHERE p.kind = 'link'
        AND p.ref = ${day}
        AND COALESCE((p.result->>'gaveUp')::boolean, false) = false
        AND COALESCE((p.result->>'ranked')::boolean, true) = true
      ORDER BY moves ASC, hints ASC, duration_ms ASC NULLS LAST, p.created_at ASC
      LIMIT 100
    `);
    const rows =
      (res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[]);
    return NextResponse.json({
      day,
      rows: (rows as Array<{
        handle: string | null;
        moves: number;
        par: number;
        hints: number;
        duration_ms: number | string | null;
      }>).map((r) => {
        const ms = r.duration_ms == null ? null : Number(r.duration_ms);
        return {
          handle: r.handle ?? null,
          moves: Number(r.moves) || 0,
          par: Number(r.par) || 0,
          hints: Number(r.hints) || 0,
          durationMs: ms != null && Number.isFinite(ms) && ms <= 24 * 3600_000 ? ms : null,
        };
      }),
    });
  }) as Promise<Response>;
}
