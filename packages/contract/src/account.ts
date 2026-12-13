/**
 * Account contract (T-0498): the signed-in player's own settings and stats.
 * Every response is strict: these routes speak only about the caller, so a
 * stray field (an email, another player's id or handle) fails the contract.
 */

import { z } from "zod";
import { Code, DayKey, NonNegInt, Tier } from "./common";
import type { RouteMap } from "./route";

/** An adjective-noun handle from the curated word lists, e.g. "swift-quartz". */
export const Handle = z.string().regex(/^[a-z]+-[a-z]+$/);

/** ISO timestamp as JSON carries a Date. */
const IsoDate = z.iso.datetime({ offset: true });

export const NotificationKind = z.enum(["daily_reminder"]);
export const NotificationChannel = z.enum(["email"]);

export const NotificationPref = z.strictObject({
  kind: NotificationKind,
  channel: NotificationChannel,
  enabled: z.boolean(),
  /** True when no explicit choice is stored and `enabled` is the default. */
  isDefault: z.boolean(),
});

const NotificationPrefs = z.strictObject({ prefs: z.array(NotificationPref) });

const TierCounts = z.strictObject({
  F: NonNegInt,
  N: NonNegInt,
  M: NonNegInt,
  C: NonNegInt,
  P: NonNegInt,
  S: NonNegInt,
});

const ThemeBest = z.strictObject({
  bestScore: z.number(),
  totalRuns: NonNegInt,
  totalScore: z.number(),
});

export const CraftStats = z.strictObject({
  totalSolves: NonNegInt,
  uniqueTargets: NonNegInt,
  atOrUnderPar: NonNegInt,
  threeStarSolves: NonNegInt,
  bestScore: z.number(),
  totalScore: z.number(),
  /** Keyed by target item slug. */
  bestByTarget: z.record(
    z.string(),
    z.strictObject({
      bestMoves: z.number(),
      bestTimeMs: z.number(),
      bestStars: z.number(),
      bestScore: z.number(),
    }),
  ),
});

export const CombineStats = z.strictObject({
  totalDiscovered: NonNegInt,
  byTier: TierCounts,
  byScope: z.strictObject({
    endless: z.strictObject({ total: NonNegInt, byTier: TierCounts }),
    daily: z.strictObject({ total: NonNegInt, byTier: TierCounts }),
  }),
  firstEver: IsoDate.nullable(),
  latest: IsoDate.nullable(),
  /** Keyed by theme code. */
  bestByTheme: z.record(z.string(), ThemeBest),
  bestByFastTheme: z.record(z.string(), ThemeBest),
  legacyBestByTheme: z.record(z.string(), ThemeBest),
  /** Best endless level reached, by theme (T-0723): the head starts on offer. */
  levelByTheme: z.record(z.string(), z.number().int().positive()).optional(),
  totalRuns: NonNegInt,
  bestScoreEver: z.number(),
  totalScoreEver: z.number(),
  completions: z.array(
    z.strictObject({
      themeCode: z.string(),
      themeLabel: z.string(),
      completedVersion: z.number(),
      completedAt: IsoDate,
      itemCount: NonNegInt,
    }),
  ),
});

export const LinkStats = z.strictObject({
  played: NonNegInt,
  solved: NonNegInt,
  gaveUp: NonNegInt,
  atPar: NonNegInt,
  noHints: NonNegInt,
  currentStreak: NonNegInt,
  bestStreak: NonNegInt,
  avgOverPar: z.number().nullable(),
});

/** One discovered item on the Collections page: live items only. */
export const AccountCollectionItem = z.strictObject({
  /** The web's `/i/<slug>` link. */
  slug: z.string().min(1),
  /** The app's item route; null if the snapshot hasn't caught up yet. */
  code: Code.nullable(),
  name: z.string().min(1),
  tier: Tier,
  kind: z.string().min(1),
  symbol: z.string().nullable(),
  /** Inner SVG markup, or null to use the kind's pictogram. */
  pictogram: z.string().nullable(),
  firstFoundAt: IsoDate,
});

const ScopeCollection = z.strictObject({
  total: NonNegInt,
  byTier: TierCounts,
  /** Newest first. */
  items: z.array(AccountCollectionItem),
});

export const AccountCollections = {
  response: z.strictObject({ endless: ScopeCollection, daily: ScopeCollection }),
};

export const AccountRunMode = z.enum(["endless", "fast", "daily"]);

export const AccountCombine = {
  response: z.strictObject({
    /** The Personal bests card: theme lists sorted by best score, high first. */
    bests: z.strictObject({
      bestScoreEver: z.number(),
      totalScoreEver: z.number(),
      totalRuns: NonNegInt,
      byTheme: z.array(z.strictObject({ theme: z.string(), bestScore: z.number() })),
      byFastTheme: z.array(z.strictObject({ theme: z.string(), bestScore: z.number(), totalRuns: NonNegInt })),
    }),
    /** The most recent daily run's board, when its theme has one; rows come from
     *  GET /api/combine/daily/leaderboard. */
    leaderboard: z.strictObject({ day: DayKey, theme: z.string(), themeLabel: z.string() }).nullable(),
    /** Theme filter chips: the themes in `runs`, sorted by label. */
    themes: z.array(z.strictObject({ code: z.string(), label: z.string() })),
    /** Up to 50 finished runs, newest first. */
    runs: z
      .array(
        z.strictObject({
          id: z.string(),
          theme: z.string(),
          themeLabel: z.string(),
          mode: AccountRunMode,
          /** The daily's day key, for daily runs. */
          daily: z.string().nullable(),
          chapter: z.number().int().nullable(),
          /** A head start's level (T-0723); absent = began at level 1. */
          startLevel: z.number().int().positive().optional(),
          score: z.number(),
          made: NonNegInt,
          createdAt: IsoDate,
        }),
      )
      .max(50),
  }),
};

export const AccountDelete = {
  response: z.strictObject({ ok: z.literal(true) }),
};

export const AccountHandleClaim = {
  body: z.strictObject({ handle: z.string() }),
  /** The handle as stored: trimmed and lowercased. */
  response: z.strictObject({ ok: z.literal(true), handle: Handle }),
};

export const AccountHandleReroll = {
  response: z.strictObject({ ok: z.literal(true), handle: Handle }),
};

export const AccountNotificationsGet = { response: NotificationPrefs };

export const AccountNotificationsPut = {
  body: z.strictObject({ kind: NotificationKind, channel: NotificationChannel, enabled: z.boolean() }),
  response: NotificationPrefs,
};

export const AccountStats = {
  response: z.strictObject({ craft: CraftStats, combine: CombineStats, link: LinkStats }),
};

export const AccountTimezone = {
  /** IANA zone name, at most 64 chars. */
  body: z.strictObject({ timezone: z.string().min(1).max(64) }),
  response: z.strictObject({ ok: z.literal(true) }),
};

export const accountRoutes = {
  "DELETE /api/account": {
    auth: "user",
    ...AccountDelete,
    notes: "Deletes the user row; sessions, accounts and FK'd data cascade.",
  },
  "POST /api/account/handle": {
    auth: "user",
    ...AccountHandleClaim,
    notes: "Locks the handle for good. 400 bad format or not from the word lists; 409 taken or already locked.",
  },
  "PATCH /api/account/handle": {
    auth: "user",
    ...AccountHandleReroll,
    notes: "Rerolls the unlocked suggestion. 409 once locked; 503 when no free candidate is found.",
  },
  "GET /api/account/collections": {
    auth: "user",
    ...AccountCollections,
    notes: "The Collections page: Combine discoveries by scope, live items only.",
  },
  "GET /api/account/combine": {
    auth: "user",
    ...AccountCombine,
    notes: "The Run history page: bests, the latest daily's board, filters and up to 50 runs. No run state or seeds.",
  },
  "GET /api/account/notifications": { auth: "user", ...AccountNotificationsGet },
  "PUT /api/account/notifications": { auth: "user", ...AccountNotificationsPut, limiter: "notifications" },
  "GET /api/account/stats": { auth: "user", ...AccountStats },
  "POST /api/account/timezone": { auth: "user", ...AccountTimezone, limiter: "notifications" },
} satisfies RouteMap;
