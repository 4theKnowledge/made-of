/**
 * Server-side glue between the pure scheduler/solver and the DB. Used by
 * the admin daily routes, the nightly top-up cron and the runtime.
 *
 * Every path that produces a day (top-up, regenerate, reset today,
 * per-day edit, preview) goes through `buildDay`, so they can't drift.
 * Writes happen in short transactions under one advisory lock; the slow
 * part (solving) runs before the transaction and is serialised in-process
 * so two admins (or admin + cron) can't interleave.
 */

import { and, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import type { Snapshot } from "../graph/snapshot";
import { buildThemeBundle } from "./data";
import type { DailyConfig } from "./daily-config";
import { getActiveDaily } from "./daily-config-db";
import {
  dayRange,
  type DailyPayload,
  lastServedBefore,
  makePayload,
  missingDays,
  nextDay,
  prevDay,
  rotationFor,
} from "./daily-schedule";
import {
  difficultyForUse,
  difficultyStatus,
  ensureDifficulty,
  type DifficultyStatus,
} from "./difficulty-db";
import {
  buildManifest,
  type DifficultyMap,
  resolveManifestPool,
  UnreachableManifest,
  UnreachablePin,
} from "./manifest-solver";
import { earliestOpenDay, isClosedDay, isOpenDay, latestOpenDay } from "@made-of/core/combine/daily-window";
import { loadAllSeasons } from "./season";
import { invalidateDailyRunsForDay } from "./run-store";
import type { ThemeBundle } from "./types";
import type { ThemeKey } from "@made-of/core/combine/types";

/** Days kept scheduled ahead of today (today included). */
export const SCHEDULE_WINDOW_DAYS = 30;

/** Arbitrary constant key for `pg_advisory_xact_lock` on schedule writes. */
const SCHEDULE_LOCK_KEY = 0x0dc0_da11;


/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

/** A day's payload for a theme, or null if no row exists. */
export async function getDailyPayload(
  themeCode: string,
  day: string,
): Promise<DailyPayload | null> {
  const rows = await getDb()
    .select({ payload: schema.combineDailies.payload })
    .from(schema.combineDailies)
    .where(and(eq(schema.combineDailies.themeCode, themeCode), eq(schema.combineDailies.day, day)))
    .limit(1);
  return rows[0] ? (rows[0].payload as DailyPayload) : null;
}

/** Live item ids that are members of a `combine_themes.code`. */
export async function fetchManifestPool(themeCode: string): Promise<string[]> {
  const rows = await getDb()
    .select({ itemId: schema.itemCombineThemes.itemId })
    .from(schema.itemCombineThemes)
    .innerJoin(schema.items, eq(schema.items.id, schema.itemCombineThemes.itemId))
    .where(and(eq(schema.itemCombineThemes.themeCode, themeCode), eq(schema.items.status, "live")));
  return rows.map((r) => r.itemId);
}

async function allRows(themeCode: string): Promise<Array<{ day: string; payload: DailyPayload }>> {
  const rows = await getDb()
    .select({ day: schema.combineDailies.day, payload: schema.combineDailies.payload })
    .from(schema.combineDailies)
    .where(eq(schema.combineDailies.themeCode, themeCode));
  return rows.map((r) => ({ day: r.day, payload: r.payload as DailyPayload }));
}

/** A window of scheduled payloads around today for the admin table.
 *  Days without a row come back with `payload: null` (a hole). */
export async function readSchedule(
  themeCode: string,
  futureDays: number = SCHEDULE_WINDOW_DAYS,
  pastDays: number = 14,
): Promise<Array<{ day: string; payload: DailyPayload | null; isPast: boolean; isLive: boolean }>> {
  // Window starts from the earliest open key so every live day shows.
  let start = earliestOpenDay();
  for (let i = 0; i < pastDays; i++) start = prevDay(start);
  const wanted = dayRange(start, pastDays + futureDays);
  const rows = await getDb()
    .select({ day: schema.combineDailies.day, payload: schema.combineDailies.payload })
    .from(schema.combineDailies)
    .where(and(eq(schema.combineDailies.themeCode, themeCode), inArray(schema.combineDailies.day, wanted)));
  const byDay = new Map(rows.map((r) => [r.day, r.payload as DailyPayload]));
  return wanted.map((day) => ({
    day,
    payload: byDay.get(day) ?? null,
    isPast: isClosedDay(day),
    isLive: isOpenDay(day),
  }));
}

/* ------------------------------------------------------------------ */
/* Context                                                             */
/* ------------------------------------------------------------------ */

/** The daily bundle exactly as players get it (seasons included), so the
 *  solver's sim plays the same game. */
export async function buildDailyBundle(
  snapshot: Snapshot,
  themeCode: ThemeKey,
  config: DailyConfig | null,
): Promise<ThemeBundle> {
  const prev = await loadAllSeasons();
  return buildThemeBundle(snapshot, themeCode, prev[themeCode] ?? 0, "daily", config);
}

/** Everything needed to build days for one (theme, config). */
export interface DailyContext {
  themeCode: ThemeKey;
  config: DailyConfig;
  bundle: ThemeBundle;
  /** Null when the config has no manifest (daily disabled). */
  pool: string[] | null;
  difficulty: DifficultyMap | null;
  difficultyFresh: boolean;
  difficultyStatus: DifficultyStatus | null;
}

/** Thrown when no difficulty map exists yet for the theme (first-ever
 *  compute is running). Routes map it to 202 + progress. */
export class DifficultyNotReady extends Error {
  constructor(public readonly status: DifficultyStatus) {
    super("difficulty is still being computed");
    this.name = "DifficultyNotReady";
  }
}

/** Build a context. `waitForDifficulty` (cron) awaits a first-ever
 *  compute instead of throwing `DifficultyNotReady`. */
export async function loadContext(
  snapshot: Snapshot,
  themeCode: ThemeKey,
  config: DailyConfig,
  opts: { waitForDifficulty?: boolean } = {},
): Promise<DailyContext> {
  const bundle = await buildDailyBundle(snapshot, themeCode, config);
  if (!config.manifest) {
    return {
      themeCode,
      config,
      bundle,
      pool: null,
      difficulty: null,
      difficultyFresh: true,
      difficultyStatus: null,
    };
  }
  const pool = resolveManifestPool(
    await fetchManifestPool(config.manifest.pool ?? themeCode),
    bundle,
  );
  let use = await difficultyForUse(bundle, themeCode);
  if (!use) {
    if (!opts.waitForDifficulty) {
      const status = await difficultyStatus(bundle, themeCode);
      throw new DifficultyNotReady(
        status.state === "computing"
          ? status
          : { state: "computing", done: 0, total: bundle.outputs.size, hasPrevious: false },
      );
    }
    const map = await ensureDifficulty(bundle, themeCode);
    use = { map, fresh: true, status: { state: "ready", computedAt: new Date().toISOString(), items: map.size } };
  }
  return {
    themeCode,
    config,
    bundle,
    pool,
    difficulty: use.map,
    difficultyFresh: use.fresh,
    difficultyStatus: use.status,
  };
}

/** The active daily's context, or null when no daily is configured. */
export async function loadActiveContext(
  snapshot: Snapshot,
  opts: { waitForDifficulty?: boolean } = {},
): Promise<DailyContext | null> {
  const active = await getActiveDaily();
  if (!active) return null;
  return loadContext(snapshot, active.themeCode, active.config, opts);
}

/* ------------------------------------------------------------------ */
/* Building one day                                                    */
/* ------------------------------------------------------------------ */

/** Build one day's payload. `rows` are the theme's other scheduled rows;
 *  only those strictly before `day` count toward rotation. Throws
 *  `UnreachablePin` / `UnreachableManifest` when the day can't be
 *  solved. `extraPins` add to the config's pins for this day only. */
export function buildDay(
  ctx: DailyContext,
  day: string,
  rows: Array<{ day: string; payload: DailyPayload }>,
  opts: { salt?: number | null; extraPins?: string[] } = {},
): DailyPayload {
  const m = ctx.config.manifest;
  if (!m || !ctx.pool || !ctx.difficulty) {
    return makePayload({ day, config: ctx.config, manifest: [] });
  }
  const extra = (opts.extraPins ?? []).filter((p) => !(m.pins ?? []).includes(p));
  const config: DailyConfig = extra.length
    ? { ...ctx.config, manifest: { ...m, pins: [...(m.pins ?? []), ...extra] } }
    : ctx.config;
  const build = buildManifest({
    bundle: ctx.bundle,
    theme: ctx.themeCode,
    config: config.manifest!,
    day,
    salt: opts.salt ?? null,
    pool: ctx.pool,
    rotation: rotationFor(lastServedBefore(rows, day), day),
    difficulty: ctx.difficulty,
  });
  return makePayload({
    day,
    config,
    manifest: build.manifest,
    bonus: build.bonus,
    meta: {
      turnsToSolve: build.turnsToSolve,
      source: build.sampler,
      ...(opts.salt != null ? { salt: opts.salt } : {}),
      ...(build.reducedFrom ? { reducedFrom: build.reducedFrom } : {}),
    },
  });
}

/** A day the solver couldn't fill, for admin feedback. */
export interface FailedDay {
  day: string;
  reason: "unreachable_pin" | "unreachable_manifest";
  items: string[];
}

function failureOf(day: string, err: unknown): FailedDay {
  if (err instanceof UnreachablePin) return { day, reason: "unreachable_pin", items: [err.pin] };
  if (err instanceof UnreachableManifest) return { day, reason: "unreachable_manifest", items: err.manifest };
  throw err;
}

/** Build `days` in order, each seeing the rows built before it.
 *  Yields between days so other requests are served. */
async function buildDays(
  ctx: DailyContext,
  days: string[],
  priorRows: Array<{ day: string; payload: DailyPayload }>,
): Promise<{ built: Array<{ day: string; payload: DailyPayload }>; failed: FailedDay[] }> {
  const rows = priorRows.slice();
  const built: Array<{ day: string; payload: DailyPayload }> = [];
  const failed: FailedDay[] = [];
  for (const day of [...days].sort()) {
    try {
      const payload = buildDay(ctx, day, rows);
      built.push({ day, payload });
      rows.push({ day, payload });
    } catch (err) {
      failed.push(failureOf(day, err));
    }
    await new Promise((r) => setImmediate(r));
  }
  return { built, failed };
}

/* ------------------------------------------------------------------ */
/* Writes                                                              */
/* ------------------------------------------------------------------ */

/** In-process serialisation of build+write jobs (single instance), so a
 *  double-click or admin + cron don't solve the same days twice. */
let chain: Promise<unknown> = Promise.resolve();
function serialised<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

async function withScheduleLock<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${SCHEDULE_LOCK_KEY})`);
    return fn(tx);
  });
}

async function upsertRows(tx: Tx, themeCode: string, rows: Array<{ day: string; payload: DailyPayload }>) {
  for (const row of rows) {
    await tx
      .insert(schema.combineDailies)
      .values({ themeCode, day: row.day, payload: row.payload })
      .onConflictDoUpdate({
        target: [schema.combineDailies.themeCode, schema.combineDailies.day],
        set: { payload: row.payload },
      });
  }
}

export interface ScheduleResult {
  themeCode: ThemeKey;
  written: string[];
  removed: number;
  failed: FailedDay[];
  difficultyFresh: boolean;
}

/** Nightly top-up: fill every missing day from the earliest open key
 *  (T-0436) through the window,
 *  including holes left by earlier failures. Never touches existing rows.
 *  Waits for a first-ever difficulty compute if needed. */
export async function topUpActiveDaily(snapshot: Snapshot): Promise<ScheduleResult | null> {
  return serialised(async () => {
    const ctx = await loadActiveContext(snapshot, { waitForDifficulty: true });
    if (!ctx) return null;
    const rows = await allRows(ctx.themeCode);
    const days = missingDays(rows.map((r) => r.day), earliestOpenDay(), SCHEDULE_WINDOW_DAYS);
    const { built, failed } = await buildDays(ctx, days, rows);
    await withScheduleLock(async (tx) => {
      for (const row of built) {
        await tx
          .insert(schema.combineDailies)
          .values({ themeCode: ctx.themeCode, day: row.day, payload: row.payload })
          .onConflictDoNothing();
      }
    });
    return { themeCode: ctx.themeCode, written: built.map((b) => b.day), removed: 0, failed, difficultyFresh: ctx.difficultyFresh };
  });
}

/** Rebuild every day that hasn't opened anywhere yet with the current
 *  config. Open days are left alone (players may be mid-run; T-0436). Builds first, then swaps in one
 *  transaction, so a failure never leaves the schedule empty. */
export async function regenerateActiveDaily(snapshot: Snapshot): Promise<ScheduleResult | null> {
  return serialised(async () => {
    const ctx = await loadActiveContext(snapshot);
    if (!ctx) return null;
    const today = latestOpenDay();
    const rows = (await allRows(ctx.themeCode)).filter((r) => r.day <= today);
    const days = dayRange(nextDay(today), SCHEDULE_WINDOW_DAYS - 1);
    const { built, failed } = await buildDays(ctx, days, rows);
    const removed = await withScheduleLock(async (tx) => {
      const del = await tx
        .delete(schema.combineDailies)
        .where(and(eq(schema.combineDailies.themeCode, ctx.themeCode), gt(schema.combineDailies.day, today)))
        .returning({ day: schema.combineDailies.day });
      await upsertRows(tx, ctx.themeCode, built);
      return del.length;
    });
    return { themeCode: ctx.themeCode, written: built.map((b) => b.day), removed, failed, difficultyFresh: ctx.difficultyFresh };
  });
}

/** Rebuild one open day's row (the admin "Reset today" escape hatch; the
 *  caller passes the admin's local key, checked open). Returns null when
 *  no daily is configured; throws the solver's errors. */
export async function resetTodayActiveDaily(
  snapshot: Snapshot,
  today: string,
): Promise<{ themeCode: ThemeKey; payload: DailyPayload } | null> {
  return serialised(async () => {
    const ctx = await loadActiveContext(snapshot);
    if (!ctx) return null;
    const rows = (await allRows(ctx.themeCode)).filter((r) => r.day < today);
    const payload = buildDay(ctx, today, rows);
    await withScheduleLock((tx) => upsertRows(tx, ctx.themeCode, [{ day: today, payload }]));
    return { themeCode: ctx.themeCode, payload };
  });
}

/** Write one day's payload (per-day edit). */
export async function writeDay(themeCode: ThemeKey, day: string, payload: DailyPayload): Promise<void> {
  await serialised(() => withScheduleLock((tx) => upsertRows(tx, themeCode, [{ day, payload }])));
}

/** Rows strictly before `day` for rotation (per-day edit and preview). */
export async function rowsBefore(themeCode: string, day: string) {
  const rows = await getDb()
    .select({ day: schema.combineDailies.day, payload: schema.combineDailies.payload })
    .from(schema.combineDailies)
    .where(and(eq(schema.combineDailies.themeCode, themeCode), lt(schema.combineDailies.day, day)));
  return rows.map((r) => ({ day: r.day, payload: r.payload as DailyPayload }));
}

/** Optional side effects when an admin changes *today's* daily (per-day
 *  edit or Reset today). By default players who already started keep the
 *  list they started with; new runs get the new one.
 *   - `restartInProgress`: invalidate today's active daily runs so those
 *     players start over on the new list.
 *   - `wipeResults`: delete today's finished results (clears today's
 *     leaderboard). Collections are never touched.
 *  Writes a grep-friendly `[admin-action]` audit line. */
export async function applyTodaySideEffects(
  themeCode: string,
  day: string,
  opts: { restartInProgress: boolean; wipeResults: boolean; actor: string; verb: string },
): Promise<{ restartedRuns: number; deletedResults: number }> {
  const restartedRuns = opts.restartInProgress ? await invalidateDailyRunsForDay(themeCode, day) : 0;
  let deletedResults = 0;
  if (opts.wipeResults) {
    const del = await getDb()
      .delete(schema.progress)
      .where(
        and(
          eq(schema.progress.kind, "combine"),
          eq(schema.progress.ref, themeCode),
          sql`${schema.progress.result}->>'daily' = ${day}`,
        ),
      )
      .returning({ id: schema.progress.id });
    deletedResults = del.length;
  }
  console.warn(
    `[admin-action] ${opts.verb} themeCode=${themeCode} day=${day} ` +
      `restartInProgress=${opts.restartInProgress} restartedRuns=${restartedRuns} ` +
      `wipeResults=${opts.wipeResults} deletedResults=${deletedResults} actorUserId=${opts.actor}`,
  );
  return { restartedRuns, deletedResults };
}
