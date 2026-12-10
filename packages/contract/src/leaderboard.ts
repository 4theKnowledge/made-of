/**
 * The leaderboard page's own data (T-0578): the days it offers, each day's
 * target and the viewer's handle. The ranked rows stay on the per-day
 * routes (`GET /api/combine/daily/leaderboard`, `GET /api/link/daily/leaderboard`).
 * Counts only: never a day's item list or a puzzle's path.
 */

import { z } from "zod";
import { DayKey, NonNegInt } from "./common";
import type { RouteMap } from "./route";

export const Leaderboard = {
  response: z.strictObject({
    /** The Combine daily theme the boards rank. */
    theme: z.string().min(1),
    /** The server's UTC day; the client follows the player's local day. */
    today: DayKey,
    /** Newest first: the newest open day and the seven before it. */
    days: z
      .array(
        z.strictObject({
          day: DayKey,
          /** Combine's core list size that day; null when there's no list. */
          combineTarget: NonNegInt.nullable(),
          /** Link's par that day; null when nobody has opened its puzzle. */
          linkPar: NonNegInt.nullable(),
        }),
      )
      .length(8),
    /** The viewer's public handle, to mark their row; null signed out or without one. */
    handle: z.string().nullable(),
  }),
};

export const leaderboardRoutes = {
  "GET /api/leaderboard": {
    auth: "optional",
    ...Leaderboard,
    limiter: "search",
    notes: "The web's /leaderboard load (src/lib/stats/leaderboard-view.ts). private, no-store: `handle` is the caller's.",
  },
} satisfies RouteMap;
