/**
 * The leaderboard page's own data (T-0578): the days it offers, each day's
 * target (Combine's core list size, Link's par) and the viewer's handle,
 * for the "You" row. The ranked rows come from the per-day routes
 * (`/api/combine/daily/leaderboard`, `/api/link/daily/leaderboard`), which
 * the page fetches as the player flips days. One loader for the web's
 * /leaderboard and `GET /api/leaderboard`, so they can't drift.
 *
 * Only counts leave: never a day's item list or a puzzle's path.
 */

import { inArray } from "drizzle-orm";
import type { z } from "zod";
import type { Leaderboard } from "@made-of/contract/leaderboard";
import { latestOpenDay, utcDayKey } from "@made-of/core/combine/daily-window";
import { prevDay } from "@/combine/daily-schedule";
import { getDailyPayload } from "@/combine/daily-schedule-db";
import { getDb, schema } from "@/db/client";

export type LeaderboardView = z.infer<(typeof Leaderboard)["response"]>;

/** The Combine daily theme the leaderboard ranks (its route's only theme). */
export const LEADERBOARD_THEME = "everything" as const;

/** How many days the page offers: 7 shown, plus one so a viewer ahead of
 *  UTC (local-midnight dailies, T-0436) still gets a full week. */
export const LEADERBOARD_DAYS = 8;

export async function loadLeaderboardView(
  handle: string | null,
  now: Date = new Date(),
): Promise<LeaderboardView> {
  const days: string[] = [];
  let cursor = latestOpenDay(now);
  for (let i = 0; i < LEADERBOARD_DAYS; i++) {
    days.push(cursor);
    cursor = prevDay(cursor);
  }

  const [targets, pars] = await Promise.all([
    Promise.all(
      days.map(async (d) => {
        try {
          const size = (await getDailyPayload(LEADERBOARD_THEME, d))?.manifest?.length ?? 0;
          return size > 0 ? size : null;
        } catch {
          return null;
        }
      }),
    ),
    // Stored puzzles only: reading a day never generates one.
    getDb()
      .select({ date: schema.dailyPuzzles.date, par: schema.dailyPuzzles.par })
      .from(schema.dailyPuzzles)
      .where(inArray(schema.dailyPuzzles.date, days))
      .then((rows) => new Map(rows.map((r) => [r.date, r.par]))),
  ]);

  return {
    theme: LEADERBOARD_THEME,
    today: utcDayKey(now),
    days: days.map((day, i) => ({ day, combineTarget: targets[i], linkPar: pars.get(day) ?? null })),
    handle,
  };
}
