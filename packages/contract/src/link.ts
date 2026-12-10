/**
 * Link (daily and free play) contract. Hard rule: the daily's answer path
 * stays on the server. Every response here is strict so a field carrying
 * more of the route than one hint, or the player's own position, fails.
 */

import { z } from "zod";
import { Code, DayKey, ItemCard, NonNegInt, PathEdge } from "./common";
import type { RouteMap } from "./route";

/** Which puzzle a move belongs to: a daily (by day, default today) or free play. */
export const PuzzleRef = z.object({
  date: DayKey.optional(),
  free: z.strictObject({ start: Code, goal: Code }).optional(),
});

export const LinkNeighbour = ItemCard.extend({
  closed: z.boolean(),
  isGoal: z.boolean(),
});

export const LinkResult = z.strictObject({
  day: DayKey,
  moves: NonNegInt,
  par: NonNegInt,
  hints: NonNegInt,
  gaveUp: z.boolean(),
  /** On the leaderboard: solved with every move tallied by the server (T-0508). */
  ranked: z.boolean(),
  durationMs: NonNegInt,
});

export const LinkDaily = {
  query: z.object({ day: DayKey.optional() }),
  response: z.strictObject({
    date: DayKey,
    number: z.number().int().positive(),
    start: ItemCard,
    goal: ItemCard,
    par: z.number().int().positive(),
  }),
};

export const LinkNeighbours = {
  body: PuzzleRef.extend({ at: Code }),
  response: z.strictObject({ arrived: ItemCard, neighbours: z.array(LinkNeighbour) }),
};

export const LinkMove = {
  body: PuzzleRef.extend({ from: Code, to: Code }),
  response: z.union([
    z.strictObject({
      ok: z.literal(true),
      done: z.boolean(),
      delta: z.enum(["closer", "same", "further"]),
      arrived: ItemCard,
      neighbours: z.array(LinkNeighbour),
    }),
    z.strictObject({ ok: z.literal(false), reason: z.literal("closed"), name: z.string() }),
    z.strictObject({ ok: z.literal(false), reason: z.literal("not_adjacent") }),
  ]),
};

export const LinkHint = {
  body: PuzzleRef.extend({ from: Code }),
  /** One step, never more. */
  response: z.strictObject({
    hint: z
      .strictObject({ code: Code, name: z.string(), recipeLabel: z.string().nullable() })
      .nullable(),
  }),
};

export const LinkGiveUp = {
  body: PuzzleRef,
  /**
   * The way, shown after giving up. Guests get it too, unrecorded; finish
   * never ranks a route the server didn't tally, so it can't be cashed in
   * (T-0508).
   */
  response: z.strictObject({ steps: z.array(ItemCard.extend({ edge: PathEdge })) }),
};

export const LinkDailyStatus = {
  query: z.object({ day: DayKey }),
  response: z.strictObject({ result: LinkResult.nullable() }),
};

export const LinkDailyFinish = {
  body: z.strictObject({ day: DayKey, path: z.array(Code).min(2).max(200) }),
  response: z.strictObject({ result: LinkResult }),
};

export const LinkDailyLeaderboard = {
  query: z.object({ day: DayKey }),
  response: z.strictObject({
    day: DayKey,
    rows: z
      .array(
        z.strictObject({
          handle: z.string().nullable(),
          moves: NonNegInt,
          par: NonNegInt,
          hints: NonNegInt,
          durationMs: NonNegInt.nullable(),
        }),
      )
      .max(100),
  }),
};

/** One day's puzzle as `GET /api/link/daily` lists it: never the path. */
export const LinkDayPuzzle = z.strictObject({
  number: z.number().int().positive(),
  par: z.number().int().positive(),
  start: ItemCard,
  goal: ItemCard,
});

export const LinkDailyDays = {
  /** Comma-separated day keys; omitted means every open day. Days that
   *  aren't open somewhere right now are left out of the answer. */
  query: z.object({ days: z.string().max(200).optional() }),
  response: z.strictObject({ days: z.record(DayKey, LinkDayPuzzle) }),
};

export const LinkDailyRank = {
  query: z.object({ day: DayKey }),
  /** The caller's place among the day's ranked solves (the leaderboard's
   *  order); null signed out, or with no ranked solve that day. */
  response: z.strictObject({
    rank: z.strictObject({ position: z.number().int().positive(), total: z.number().int().positive() }).nullable(),
  }),
};

export const LinkFreeplayStart = {
  body: z.strictObject({ start: Code, goal: Code }),
  /** Par only: free play never ships its path either. */
  response: z.strictObject({
    ok: z.literal(true),
    par: z.number().int().positive(),
    start: ItemCard,
    goal: ItemCard,
  }),
};

export const linkRoutes = {
  "GET /api/link": { auth: "none", ...LinkDaily, limiter: "daily" },
  "POST /api/link/neighbours": { auth: "none", ...LinkNeighbours, limiter: "dailyMove" },
  "POST /api/link/move": {
    auth: "optional",
    ...LinkMove,
    limiter: "dailyMove",
    notes: "Signed in, a daily move is tallied toward the result.",
  },
  "POST /api/link/hint": {
    auth: "optional",
    ...LinkHint,
    limiter: "dailyMove",
    notes: "Signed in, a daily hint is tallied.",
  },
  "POST /api/link/giveup": {
    auth: "optional",
    ...LinkGiveUp,
    limiter: "dailyMove",
    notes:
      "Signed in, records the give-up before revealing. Guests get the way unrecorded; finish won't rank it (T-0508).",
  },
  "GET /api/link/daily/status": { auth: "optional", ...LinkDailyStatus, notes: "Signed out: { result: null }." },
  "POST /api/link/daily/finish": {
    auth: "user",
    ...LinkDailyFinish,
    limiter: "dailyMove",
    notes:
      "Scores from the server's move/hint tally; ranked only when the tally covers the route, else stored unranked (T-0508).",
  },
  "GET /api/link/daily/leaderboard": { auth: "none", ...LinkDailyLeaderboard, limiter: "search" },
  "GET /api/link/daily": {
    auth: "none",
    ...LinkDailyDays,
    limiter: "daily",
    notes: "T-0578: the web home's Link load (src/graph/link-days.ts). Open days only; never the path. Edge-cached 60 s.",
  },
  "GET /api/link/daily/rank": {
    auth: "optional",
    ...LinkDailyRank,
    limiter: "search",
    notes: "T-0578 (runbook C10): signed out, { rank: null }. 400 for a malformed day. private, no-store.",
  },
  "POST /api/link/freeplay/start": { auth: "none", ...LinkFreeplayStart, limiter: "daily" },
} satisfies RouteMap;
