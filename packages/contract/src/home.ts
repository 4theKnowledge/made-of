/**
 * `GET /api/home` (T-0578): the app's Play tab in one request. Today's
 * dailies (the Link puzzle without its path, the Combine daily's list size
 * without its items), the signed-in player's Link result and streak, the
 * Combine themes, a few starter items, Explore today's picks, and the active runs to continue
 * (summaries only: never a seed or a state, D14).
 */

import { z } from "zod";
import { CombineThemes } from "./combine";
import { RunSummary } from "./combine-runs";
import { DayKey, ItemCard, NonNegInt } from "./common";
import { LinkDayPuzzle, LinkResult } from "./link";
import type { RouteMap } from "./route";

export const Home = {
  /** The player's local day; must be open somewhere. Omitted: the UTC day. */
  query: z.object({ day: DayKey.optional() }),
  response: z.strictObject({
    day: DayKey,
    /** Today's Link; null when it couldn't be built. */
    link: LinkDayPuzzle.nullable(),
    /** The signed-in player's stored result for the day; null signed out or unplayed. */
    linkResult: LinkResult.nullable(),
    /** Consecutive solved Link days; null signed out. */
    linkStreak: z.strictObject({ current: NonNegInt, best: NonNegInt }).nullable(),
    /** Consecutive days with the Combine daily's core list complete (T-0641); null signed out. */
    combineStreak: z.strictObject({ current: NonNegInt, best: NonNegInt }).nullable(),
    combine: z.strictObject({
      /** The daily's host theme, to start the run on. */
      theme: z.string().min(1),
      /** Finished on any device; null signed out (only the device knows). */
      finished: z.boolean().nullable(),
      /** The day's core list size; null when there's no list yet. */
      target: NonNegInt.nullable(),
    }),
    themes: CombineThemes.response.shape.themes,
    /** A few items to open straight away (live only). */
    starters: z.array(ItemCard).max(6),
    /**
     * Explore today (T-0709): the day's suggested item first, the same for
     * everyone, then a few more for the card's Another button. Live items
     * made from at least two things, each with its one-line fact and its
     * own pictogram markup (null: its kind's stands in), so the app draws
     * each pick at once instead of fetching its art when shown (T-0712).
     * Optional only so a server from before T-0712 still validates.
     */
    explore: z
      .array(ItemCard.extend({ fact: z.string().min(1), pictogram: z.string().nullable().optional() }))
      .max(8),
    /**
     * New this week (T-0795): items live within 7 days, newest first, at
     * most 6. Optional only so a server from before it still validates.
     */
    newItems: z.array(ItemCard).max(6).optional(),
    /** The caller's active Combine runs, newest first. */
    runs: z.array(RunSummary),
  }),
};

export const homeRoutes = {
  "GET /api/home": {
    auth: "optional",
    ...Home,
    limiter: "daily",
    notes:
      "T-0578: the Play tab. Works signed out and for guests (runs via the player cookie, never minted here). 400 { error: 'closed_day' } for a day that isn't open. private, no-store.",
  },
} satisfies RouteMap;
