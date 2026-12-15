/**
 * GET /api/home?day=YYYY-MM-DD (T-0578): the app's Play tab in one
 * request, instead of the six it made piecemeal (the Link daily, its
 * status, the Combine themes, the daily's status and list size, and the
 * starter items by search). Framework free, so Next and apps/server serve
 * the same handler.
 *
 * Shares its loaders with the web: the Link puzzle with the home page's
 * Link card (src/graph/link-days.ts), the themes with /api/combine/themes,
 * the run summaries with /api/combine/runs/active?view=thin, the streak
 * with /account's stats (src/lib/stats/link.ts), the Combine daily streak
 * with the daily intro's (src/lib/stats/combine-daily.ts).
 *
 * Hard rules: the Link path and the Combine daily's items stay on the
 * server (a puzzle's ends and par, a list's size), and runs ship as
 * summaries, never a seed or a state (D14). Works signed out; a guest's
 * runs come from the player cookie, which this GET never mints.
 */

import { and, eq, sql } from "drizzle-orm";
import { isOpenDay, utcDayKey } from "@made-of/core/combine/daily-window";
import { DEFAULT_THEME } from "@made-of/core/combine/types";
import { requestRunOwner, requestUserId } from "@/api/combine/request";
import { listPlayableThemes } from "@/api/combine/themes";
import { card } from "@/api/link";
import { limiters, visitorKey, withRateLimit } from "@/api/rate-limit";
import { json, queryOf } from "@/api/respond";
import { getActiveDaily } from "@/combine/daily-config-db";
import { getDailyPayload } from "@/combine/daily-schedule-db";
import { listActiveRuns } from "@/combine/run-store";
import { runSummary } from "@/combine/run-summary";
import { getDb, schema } from "@/db/client";
import { linkDayPuzzles } from "@/graph/link-days";
import { linkResult } from "@/graph/link-runs";
import { explorePicks } from "@/graph/explore-pick";
import { getLiveSnapshot } from "@/graph/live";
import { newThisWeek } from "@/graph/newness";
import { computeCombineDailyRecord, type CombineDailyRow } from "@/lib/stats/combine-daily";
import { computeLinkStats, type LinkRow } from "@/lib/stats/link";

/** Items Play offers to open straight away, by slug; missing ones are left out. */
export const HOME_STARTERS = ["bread", "glass", "smartphone"] as const;

export async function GET(req: Request): Promise<Response> {
  return withRateLimit(req, limiters.daily, visitorKey(req), () => home(req)) as Promise<Response>;
}

async function home(req: Request): Promise<Response> {
  const asked = queryOf(req).get("day");
  if (asked != null && !isOpenDay(asked)) return json({ error: "closed_day" }, 400);
  const day = asked ?? utcDayKey();

  const [live, uid, owner, active] = await Promise.all([
    getLiveSnapshot(),
    requestUserId(req),
    requestRunOwner(req),
    getActiveDaily(),
  ]);
  const theme = active?.themeCode ?? DEFAULT_THEME;
  const db = getDb();
  const p = schema.progress;

  const [puzzles, result, linkRows, combineRows, target, themes, runs] = await Promise.all([
    linkDayPuzzles(live, [day]),
    uid ? linkResult(uid, day) : null,
    uid
      ? db
          .select({ ref: p.ref, result: p.result })
          .from(p)
          .where(and(eq(p.userId, uid), eq(p.kind, "link")))
      : null,
    // Every Combine daily the player has finished, one small row per day:
    // today's "finished" and the streak (T-0641), as /api/combine/daily/status.
    uid
      ? (db
          .select({ result: p.result })
          .from(p)
          .where(and(eq(p.userId, uid), eq(p.kind, "combine"), sql`${p.result}->>'daily' is not null`)) as Promise<CombineDailyRow[]>)
      : null,
    getDailyPayload(theme, day).then(
      (payload) => payload?.manifest?.length || null,
      () => null,
    ),
    listPlayableThemes(),
    owner ? listActiveRuns(owner) : [],
  ]);

  const puzzle = puzzles[0];
  const stats = linkRows ? computeLinkStats(linkRows as LinkRow[], day) : null;
  const finished = combineRows ? combineRows.some((r) => r.result.daily === day) : null;
  const combineStreak = combineRows ? computeCombineDailyRecord(combineRows, day).streak : null;
  const starters = HOME_STARTERS.flatMap((slug) => {
    const node = live.snapshot.bySlug.get(slug);
    return node ? [card(live, node)] : [];
  });

  return json(
    {
      day,
      link: puzzle
        ? { number: puzzle.number, par: puzzle.par, start: card(live, puzzle.start), goal: card(live, puzzle.goal) }
        : null,
      // Only the contract's fields, whatever else the stored row carries.
      linkResult: result && {
        day: result.day,
        moves: result.moves,
        par: result.par,
        hints: result.hints,
        gaveUp: result.gaveUp,
        ranked: result.ranked,
        durationMs: result.durationMs ?? 0,
      },
      linkStreak: stats ? { current: stats.currentStreak, best: stats.bestStreak } : null,
      combineStreak,
      combine: { theme, finished, target },
      themes,
      starters,
      newItems: newThisWeek(live.snapshot.nodes.values()).map((node) => card(live, node)),
      explore: explorePicks(live.snapshot.nodes.values(), day).map((node) => ({
        ...card(live, node),
        fact: node.fact.trim(),
        // The same answer as /api/pictograms/item/<name> (T-0712).
        pictogram: node.pictogram ?? null,
      })),
      runs: runs
        .map(runSummary)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    },
    200,
    { "cache-control": "private, no-store" },
  );
}
