import { requestSession } from "@/api/combine/request";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { limiters, visitorKey, withRateLimit } from "@/api/rate-limit";
import { isOpenDay } from "@made-of/core/combine/daily-window";
import { getActiveDaily } from "@/combine/daily-config-db";
import { DEFAULT_THEME } from "@made-of/core/combine/types";
import { computeCombineDailyRecord, type CombineDailyRow } from "@/lib/stats/combine-daily";

/**
 * Has the signed-in player finished a day's daily? (T-0446)
 *
 * GET /api/combine/daily/status?day=YYYY-MM-DD → { finished: boolean | null, theme, record }
 *
 * `theme` is the daily's host theme (the active daily config, else the
 * default theme), so a client can start the daily on it (T-0557).
 *
 * `day` is the player's local day key and must be open right now.
 * "Finished" = a `progress` row for that day (same as the leaderboard). The
 * in-app "daily not played" dot uses this to clear itself when the daily
 * was finished on another device. Signed-out visitors get `null`: their
 * finishes aren't stored server-side, so only their device knows.
 *
 * `record` (T-0582, the daily intro): the signed-in player's streak and
 * their results for `day` and the day before, counts only (never the
 * day's items). `null` signed out.
 */
export async function GET(req: Request) {
  return withRateLimit(req, limiters.search, visitorKey(req), () => status(req)) as Promise<Response>;
}

async function status(req: Request): Promise<Response> {
  const day = new URL(req.url).searchParams.get("day") ?? "";
  if (!isOpenDay(day)) return Response.json({ error: "invalid_day" }, { status: 400 });
  const headers = { "cache-control": "no-store" };
  // The daily's host theme (T-0557): the app starts the daily run on it
  // and reads its leaderboard, rather than assuming "everything".
  const theme = (await getActiveDaily())?.themeCode ?? DEFAULT_THEME;
  const session = await requestSession(req);
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return Response.json({ finished: null, theme, record: null }, { headers });
  const p = schema.progress;
  // Every daily the player has finished: one small row per day, so the
  // streak can be counted here (the same rows the leaderboard reads).
  const rows = (await getDb()
    .select({ result: p.result })
    .from(p)
    .where(and(eq(p.userId, userId), eq(p.kind, "combine"), sql`${p.result}->>'daily' is not null`))) as CombineDailyRow[];
  const finished = rows.some((r) => r.result.daily === day);
  return Response.json({ finished, theme, record: computeCombineDailyRecord(rows, day) }, { headers });
}
