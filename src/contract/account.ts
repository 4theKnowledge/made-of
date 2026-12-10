/**
 * Account contract (T-0498): the signed-in player's own settings and stats.
 * Every response is strict: these routes speak only about the caller, so a
 * stray field (an email, another player's id or handle) fails the contract.
 */

import { z } from "zod";
import { NonNegInt } from "./common";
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
  "GET /api/account/notifications": { auth: "user", ...AccountNotificationsGet },
  "PUT /api/account/notifications": { auth: "user", ...AccountNotificationsPut, limiter: "notifications" },
  "GET /api/account/stats": { auth: "user", ...AccountStats },
  "POST /api/account/timezone": { auth: "user", ...AccountTimezone, limiter: "notifications" },
} satisfies RouteMap;
