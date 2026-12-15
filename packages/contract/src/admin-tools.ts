/**
 * Admin routes behind the app's phone tools (runbook Phase 4b step 4,
 * T-0605): the Combine daily schedule, the kind list for quick item edits,
 * and the test-email preview. Admin-only (role-checked; `/api/admin/` is
 * exempt from the player route map), so these are not in `routes`; the app
 * imports them as types. Loose `z.object` because they're admin display
 * data. Item rows for quick edits are in `admin-queues.ts` (T-0604).
 *
 * Daily payloads hold the day's answers: admin-only data, never cached on
 * the device.
 */

import { z } from "zod";

/** `DailyConfig` (src/combine/daily-config.ts). Empty = the daily is off. */
export const AdminDailyConfig = z.object({
  manifest: z
    .object({
      pool: z.string().optional(),
      size: z.number(),
      bonusSize: z.number().optional(),
      pins: z.array(z.string()).optional(),
      partnerBias: z.number().optional(),
    })
    .optional(),
});

/** `DailyPayload` (src/combine/daily-schedule.ts): one scheduled day. */
export const AdminDailyPayload = z.object({
  version: z.number(),
  config: AdminDailyConfig,
  seed: z.number(),
  manifest: z.array(z.string()),
  bonus: z.array(z.string()).optional(),
  meta: z
    .object({
      turnsToSolve: z.number().nullable(),
      source: z.enum(["cluster", "flat", "explicit"]),
      salt: z.number().optional(),
      reducedFrom: z.number().optional(),
    })
    .optional(),
});

export const AdminDailyRow = z.object({
  day: z.string(),
  /** Null when the day has no row (not built yet, or the solver couldn't). */
  payload: AdminDailyPayload.nullable(),
  /** Ended in every time zone. */
  isPast: z.boolean(),
  /** "Today" somewhere right now: players may be mid-run. */
  isLive: z.boolean(),
});

/** `GET /api/admin/combine/daily`: the theme picker, the saved config and the schedule (past 14 days, then upcoming). */
export const AdminDaily = {
  response: z.object({
    themes: z.array(z.object({ code: z.string(), label: z.string() })),
    active: z.object({ themeCode: z.string(), config: AdminDailyConfig }).nullable(),
    schedule: z.array(AdminDailyRow),
  }),
};

export const AdminDifficultyStatus = z.discriminatedUnion("state", [
  z.object({ state: z.literal("ready"), computedAt: z.string(), items: z.number() }),
  z.object({ state: z.literal("computing"), done: z.number(), total: z.number(), hasPrevious: z.boolean().optional() }),
  z.object({ state: z.literal("missing") }),
]);

/** `GET /api/admin/combine/daily/difficulty`: the solve-rate cache for the daily theme (opening it warms the cache). */
export const AdminDailyDifficulty = {
  response: z.object({ status: AdminDifficultyStatus, themeCode: z.string().nullable() }),
};

/** `GET /api/admin/combine/daily/pool-members?pool=`: the pool's live items, by name. */
export const AdminDailyPoolMembers = {
  response: z.object({ pool: z.string(), items: z.array(z.object({ id: z.string(), name: z.string() })) }),
};

const FailedDay = z.object({ day: z.string(), reason: z.string(), items: z.array(z.string()) });

/**
 * The daily writes answer `{ ok: true, … }`, or `{ error, message }` with a
 * 4xx, or (difficulty still measuring) `{ error: "difficulty_computing",
 * message, status }` with a 202: check `ok`, not just the HTTP status.
 */
const DailyWriteError = z.object({ ok: z.undefined().optional(), error: z.string(), message: z.string().optional() });

/** `POST /api/admin/combine/daily/regenerate`: rebuild every day after today from the saved config. */
export const AdminDailyRegenerate = {
  response: z.union([
    z.object({
      ok: z.literal(true),
      themeCode: z.string(),
      written: z.number(),
      removed: z.number().optional(),
      failed: z.array(FailedDay),
      difficultyFresh: z.boolean().optional(),
    }),
    DailyWriteError,
  ]),
};

/**
 * `PUT /api/admin/combine/daily/:day`: rebuild one day (today or later) with
 * the solver (`rerollSalt`, `extraPins`) or save a hand-picked list
 * (`explicitManifest`). `dryRun` builds without writing. Today only:
 * `restartInProgress`, `wipeResults`.
 */
export const AdminDailyDay = {
  body: z.object({
    extraPins: z.array(z.string()).optional(),
    rerollSalt: z.number().nullable().optional(),
    explicitManifest: z.array(z.string()).optional(),
    explicitBonus: z.array(z.string()).optional(),
    dryRun: z.boolean().optional(),
    restartInProgress: z.boolean().optional(),
    wipeResults: z.boolean().optional(),
  }),
  response: z.union([
    z.object({
      ok: z.literal(true),
      saved: z.boolean(),
      restartedRuns: z.number(),
      deletedResults: z.number(),
      themeCode: z.string(),
      day: z.string(),
      payload: AdminDailyPayload,
      turnsToSolve: z.number().nullable(),
    }),
    DailyWriteError,
  ]),
};

/** `POST /api/admin/combine/daily/reset-today`: rebuild today (`confirmDay`, the admin's local day) from the saved config. */
export const AdminDailyResetToday = {
  body: z.object({ confirmDay: z.string(), restartInProgress: z.boolean().optional(), wipeResults: z.boolean().optional() }),
  response: z.union([
    z.object({ ok: z.literal(true), deletedResults: z.number().optional(), restartedRuns: z.number().optional() }),
    DailyWriteError,
  ]),
};

/** `GET /api/admin/kinds`: the kind vocabulary, in the admin's order. */
export const AdminKindsList = {
  response: z.object({
    kinds: z.array(
      z.object({
        code: z.string(),
        label: z.string(),
        description: z.string().nullable(),
        /** Set on a sub-kind: its top-level kind (T-0802). An item's `kind` is always top-level. */
        parent: z.string().nullable(),
        position: z.number(),
      }),
    ),
  }),
};

/** The test emails (src/lib/email/test-emails.ts `TEST_EMAIL_KINDS`). */
export const AdminTestEmailKind = z.enum(["daily_reminder", "sign_in_code"]);

/** `GET /api/admin/email-test?kind=`: the email as it would be sent now. 409 `unavailable` when it can't be built (e.g. no daily today). */
export const AdminEmailPreview = {
  response: z.object({ subject: z.string(), html: z.string(), text: z.string() }),
};

/** `POST /api/admin/email-test`: send a "[Test]" copy. `status: "logged"` when there's no Resend key (written to the server log). */
export const AdminEmailSend = {
  body: z.object({ kind: AdminTestEmailKind, to: z.string() }),
  response: z.object({ ok: z.literal(true), status: z.string().optional() }),
};

/** `GET /api/admin/combine/runs/active` (T-0775): every active Combine run,
 *  most recently played first. Players by handle only, never email or
 *  name. `content`: `current` plays the live content; `older` was pinned
 *  before a later change and keeps playing; `unpinned` started before
 *  pinning (T-0767) and ends on the next play-affecting approval. */
export const AdminActiveRun = z.object({
  id: z.string(),
  theme: z.string(),
  mode: z.string(),
  day: z.string().nullable(),
  handle: z.string().nullable(),
  guest: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  score: z.number().nullable(),
  moves: z.number().nullable(),
  level: z.number().nullable(),
  content: z.enum(["current", "older", "unpinned"]),
  staleEngine: z.boolean(),
});
export const AdminActiveRuns = {
  response: z.object({ runs: z.array(AdminActiveRun) }),
};
