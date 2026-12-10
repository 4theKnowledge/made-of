/**
 * Combine contract, the routes outside a run (runs live in their own
 * module). Hard rules: the daily's item list stays on the server (status
 * and leaderboard carry counts only), leaderboards show handles only (no
 * user ids or emails), and every write touches the caller's own rows.
 * Those responses are strict so a stray field fails the contract.
 *
 * Ids here are raw item / recipe UUIDs, not the opaque 8-char codes the
 * item and Link APIs use: the web's Combine client works on the bundle's
 * ids. Under the app's id scheme (common.ts, T-0578) reactions take a
 * run's own handles (they're raised from a run's cards); the collection
 * and theme completion are `client: "web"`.
 */

import { z } from "zod";
import { DayKey, NonNegInt } from "./common";
import type { RouteMap } from "./route";

export const CombineScope = z.enum(["endless", "daily"]);
/** Any 8-4-4-4-12 hex id (seeded ids needn't be RFC v4). */
export const Uuid = z.guid();
const IsoTime = z.iso.datetime();

export const CombineCollection = {
  /** An unknown scope is read as `endless`, not refused. */
  query: z.object({ scope: CombineScope.optional() }),
  response: z.strictObject({
    /** itemId → epoch ms of first discovery, in that scope only. */
    found: z.record(Uuid, NonNegInt),
    /** itemId → recipe signatures used (mastery). Only items with some. */
    signatures: z.record(Uuid, z.array(z.string()).min(1)),
  }),
};

export const CombineDailyLeaderboard = {
  query: z.object({ day: DayKey, theme: z.literal("everything").optional() }),
  response: z.strictObject({
    day: DayKey,
    theme: z.string(),
    rows: z
      .array(
        z.strictObject({
          handle: z.string().nullable(),
          manifestFound: NonNegInt,
          manifestSize: NonNegInt,
          bonusFound: NonNegInt,
          bonusSize: NonNegInt,
          turns: NonNegInt,
          durationMs: NonNegInt.nullable(),
          score: z.number().int(),
        }),
      )
      .max(100),
  }),
};

/** One finished daily, as the player's own record shows it (T-0582). */
export const CombineDailyResult = z.strictObject({
  /** Turns at core completion, else total turns (what the leaderboard ranks). */
  turns: NonNegInt,
  coreFound: NonNegInt,
  coreSize: NonNegInt,
  bonusFound: NonNegInt,
  bonusSize: NonNegInt,
  score: z.number(),
  made: NonNegInt,
  durationMs: NonNegInt.nullable(),
});

export const CombineDailyStatus = {
  /** The player's local day; must be open somewhere right now. */
  query: z.object({ day: DayKey }),
  /** `finished` is `null` signed out: only the device knows a guest's finish.
   *  `theme` is the daily's host theme, to start the run on (T-0557). */
  response: z.strictObject({
    finished: z.boolean().nullable(),
    theme: z.string().min(1),
    /** The daily intro's numbers (T-0582); null signed out. Counts only. */
    record: z
      .strictObject({
        /** Consecutive days with the core list completed, ending `day` or the day before. */
        streak: z.strictObject({ current: NonNegInt, best: NonNegInt }),
        today: CombineDailyResult.nullable(),
        /** The day before `day`. */
        yesterday: CombineDailyResult.nullable(),
      })
      .nullable(),
  }),
};

export const ReactionValue = z.union([z.literal(-1), z.literal(0), z.literal(1)]);
export const ReactionTally = z.strictObject({
  mine: z.union([z.literal(-1), z.literal(1)]).nullable(),
  up: NonNegInt,
  down: NonNegInt,
});

export const CombineReactionsGet = {
  /** Comma-separated UUIDs, at most 200 of each kind. */
  query: z.object({ recipe: z.string().optional(), item: z.string().optional() }),
  response: z.strictObject({
    recipe: z.record(Uuid, ReactionTally),
    item: z.record(Uuid, ReactionTally),
  }),
};

export const CombineReactionsPost = {
  body: z.strictObject({
    targetKind: z.enum(["recipe", "item"]),
    targetId: Uuid,
    /** 0 clears the caller's reaction. */
    value: ReactionValue,
    reason: z.string().max(1000).optional(),
  }),
  response: z.strictObject({ ok: z.literal(true), value: ReactionValue }),
};

export const CombineThemes = {
  response: z.strictObject({
    themes: z.array(
      z.object({
        code: z.string().min(1),
        label: z.string().min(1),
        description: z.string(),
        pictogram: z.string().nullable(),
        memberCount: z.number().int().positive(),
      }),
    ),
  }),
};

export const CombineTutorialSeen = {
  response: z.strictObject({ ok: z.literal(true) }),
};

/** T-0557: whether the signed-in player has seen (or waved off) the tutorial. */
export const CombineTutorialSeenGet = {
  response: z.strictObject({ seen: z.boolean() }),
};

export const ThemeCompletionGet = {
  response: z.strictObject({
    completions: z.array(
      z.strictObject({
        themeCode: z.string().min(1),
        completedVersion: NonNegInt,
        completedAt: IsoTime,
        itemCount: NonNegInt,
      }),
    ),
  }),
};

export const ThemeCompletionPost = {
  body: z.strictObject({ themeCode: z.string().min(1), version: NonNegInt }),
  response: z.strictObject({
    ok: z.literal(true),
    alreadyRecorded: z.boolean(),
    completedVersion: NonNegInt,
    itemCount: NonNegInt,
    completedAt: IsoTime,
  }),
};

export const combineRoutes = {
  "GET /api/combine/collection": {
    auth: "user",
    client: "web",
    ...CombineCollection,
    notes: "Endless and daily collections are separate; scope defaults to endless.",
  },
  "POST /api/combine/collection": {
    auth: "none",
    notes: "Retired (T-0195): always 410 Gone. Discoveries are written from a run's replay log.",
  },
  "GET /api/combine/daily/leaderboard": {
    auth: "none",
    ...CombineDailyLeaderboard,
    limiter: "search",
    notes: "Top 100, one row per player, handles only. Ranks on core found, then turns.",
  },
  "GET /api/combine/daily/status": {
    auth: "optional",
    ...CombineDailyStatus,
    limiter: "search",
    notes: "400 for a day that isn't open somewhere now.",
  },
  "GET /api/combine/reactions": {
    auth: "optional",
    ...CombineReactionsGet,
    notes: "Public up/down counts; `mine` is the caller's own vote (null signed out).",
  },
  "POST /api/combine/reactions": { auth: "user", ...CombineReactionsPost },
  "GET /api/combine/themes": {
    auth: "none",
    ...CombineThemes,
    notes: "Published themes with at least one member only.",
  },
  "POST /api/combine/tutorial-seen": { auth: "user", ...CombineTutorialSeen },
  "GET /api/combine/tutorial-seen": { auth: "user", ...CombineTutorialSeenGet },
  "GET /api/me/combine/theme-completion": { auth: "user", client: "web", ...ThemeCompletionGet },
  "POST /api/me/combine/theme-completion": {
    auth: "user",
    client: "web",
    ...ThemeCompletionPost,
    notes:
      "404 unknown theme; 409 { error: 'version_mismatch', currentVersion } on a stale version; " +
      "403 { error: 'not_complete', missing: itemId[] } until every endless discovery is in. Idempotent.",
  },
} satisfies RouteMap;
