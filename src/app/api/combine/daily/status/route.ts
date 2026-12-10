import { NextResponse, type NextRequest } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { getSession } from "@/lib/session";
import { limiters, visitorKey, withRateLimit } from "@/api/rate-limit";
import { isOpenDay } from "@made-of/core/combine/daily-window";
import { getActiveDaily } from "@/combine/daily-config-db";
import { DEFAULT_THEME } from "@made-of/core/combine/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Has the signed-in player finished a day's daily? (T-0446)
 *
 * GET /api/combine/daily/status?day=YYYY-MM-DD → { finished: boolean | null, theme }
 *
 * `theme` is the daily's host theme (the active daily config, else the
 * default theme), so a client can start the daily on it (T-0557).
 *
 * `day` is the player's local day key and must be open right now.
 * "Finished" = a `progress` row for that day (same as the leaderboard). The
 * in-app "daily not played" dot uses this to clear itself when the daily
 * was finished on another device. Signed-out visitors get `null`: their
 * finishes aren't stored server-side, so only their device knows.
 */
export async function GET(req: NextRequest) {
  return withRateLimit(req, limiters.search, visitorKey(req), () => status(req)) as Promise<Response>;
}

async function status(req: NextRequest): Promise<Response> {
  const day = req.nextUrl.searchParams.get("day") ?? "";
  if (!isOpenDay(day)) return NextResponse.json({ error: "invalid_day" }, { status: 400 });
  const headers = { "cache-control": "no-store" };
  // The daily's host theme (T-0557): the app starts the daily run on it
  // and reads its leaderboard, rather than assuming "everything".
  const theme = (await getActiveDaily())?.themeCode ?? DEFAULT_THEME;
  const session = await getSession();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ finished: null, theme }, { headers });
  const p = schema.progress;
  const rows = await getDb()
    .select({ one: sql<number>`1` })
    .from(p)
    .where(and(eq(p.userId, userId), eq(p.kind, "combine"), sql`${p.result}->>'daily' = ${day}`))
    .limit(1);
  return NextResponse.json({ finished: rows.length > 0, theme }, { headers });
}
