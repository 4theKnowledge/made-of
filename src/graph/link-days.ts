/**
 * The Link dailies for a set of open days: number, par, start and goal,
 * never the path (hard rule: daily answers stay on the server). One loader
 * for the web home page's Link card and `GET /api/link/daily` (T-0578), so
 * the site and the app show the same puzzle for a day.
 */

import { isOpenDay, openDays } from "@made-of/core/combine/daily-window";
import { dailyPuzzleFor } from "./link-puzzle";
import type { LiveSnapshot } from "./live";
import type { GraphNode } from "./types";

export interface LinkDayPuzzle {
  day: string;
  number: number;
  par: number;
  start: GraphNode;
  goal: GraphNode;
}

/**
 * The puzzle for each requested day that's open right now (default: every
 * open day), oldest first. Closed and future days are left out, so a
 * client can't read a puzzle before its day starts anywhere. A day whose
 * puzzle can't be built is left out too, and logged.
 */
export async function linkDayPuzzles(
  live: LiveSnapshot,
  days: readonly string[] = openDays(),
  now: Date = new Date(),
): Promise<LinkDayPuzzle[]> {
  const wanted = [...new Set(days)].filter((d) => isOpenDay(d, now)).sort();
  const out: LinkDayPuzzle[] = [];
  for (const day of wanted) {
    try {
      const p = await dailyPuzzleFor(live, day);
      const start = live.snapshot.nodes.get(p.startId);
      const goal = live.snapshot.nodes.get(p.goalId);
      if (start && goal) out.push({ day, number: p.n, par: p.par, start, goal });
    } catch (err) {
      console.error("[link-days] daily", day, err);
    }
  }
  return out;
}
