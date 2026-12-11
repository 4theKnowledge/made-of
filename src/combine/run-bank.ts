/**
 * Banking a Combine run that is being ended without a finish (T-0619):
 * an engine bump, a theme or knowledge-base edit, a merge collision. Before
 * T-0619 those paths only flipped the run to `invalidated`, so a signed-in
 * player's in-flight run never reached their scores or collection (found in
 * production on 11 Dec 2026: endless runs worth 73k and 53k, and a daily of
 * 324 moves, were lost that way).
 *
 * `bankRun` writes the run's stored state as a finished result (the same
 * shape `/finish` writes, tagged with `runId` and `bankedReason`) and unions
 * its finds into the player's collection. It is idempotent per run (a
 * result already carrying the run's id is never written twice), never
 * writes a second result for a daily day the player already has, and skips
 * guests (who have no records) and runs with nothing in them. It never
 * changes the run's status: callers end or invalidate it afterwards.
 */

import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import type { CombineRun } from "@/db/schema";
import { writeDiscoveriesFromState } from "./discoveries-writer";
import { ENGINE_REVISION, upgradeState, type GameState } from "./engine";
import { dailyResultFields } from "./progress-writer";
import { SCORE_SEASON } from "./score-season";
import { loadSeason } from "./season";

export type BankOutcome =
  | "banked"
  | "discoveries-only"
  | "skipped-guest"
  | "skipped-empty"
  | "skipped-already-banked"
  | "failed";

export interface BankOptions {
  /** Why the run is being banked: "engine-bump", "theme-edit", "recovery"… */
  reason: string;
  /** Endless score season to stamp; defaults to the current one. The
   *  recovery passes 1 for runs started before season 2. */
  scoreSeason?: number;
  /** Report what would happen without writing. */
  dryRun?: boolean;
}

/** When score season 2 (missions) went live (commit ffa0b1db). */
export const SEASON_2_STARTED_AT = new Date("2026-12-09T12:54:56Z");

/** The endless score season a run belongs to, from when it started. */
export function seasonForRun(run: Pick<CombineRun, "createdAt">): number {
  return run.createdAt && run.createdAt < SEASON_2_STARTED_AT ? 1 : SCORE_SEASON;
}

/** The finished-result payload for a banked run (pure, for tests). */
export function bankedResult(
  run: Pick<CombineRun, "id" | "mode" | "dailyKey" | "engineVersion" | "startedAt" | "updatedAt">,
  stored: GameState,
  opts: { reason: string; season: number; scoreSeason: number },
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    score: stored.score,
    made: stored.made,
    chapter: stored.chapter,
    season: opts.season,
    mode: run.mode,
    engineVersion: run.engineVersion,
    engineRevision: ENGINE_REVISION,
    runId: run.id,
    bankedReason: opts.reason,
  };
  if (run.mode === "endless") base.scoreSeason = opts.scoreSeason;
  if (run.mode !== "daily") return base;
  // Time played, not time until it was banked: the last save, capped at a day.
  const started = run.startedAt?.getTime();
  const last = run.updatedAt?.getTime();
  const durationMs =
    started != null && last != null && last >= started ? Math.min(last - started, 24 * 60 * 60 * 1000) : null;
  return { ...base, daily: run.dailyKey || null, ...dailyResultFields(stored), durationMs };
}

export async function bankRun(run: CombineRun, opts: BankOptions): Promise<BankOutcome> {
  if (run.ownerKind !== "user") return "skipped-guest";
  let stored: GameState;
  try {
    stored = upgradeState(run.stateJson as unknown as GameState);
  } catch {
    return "skipped-empty";
  }
  if (!stored || ((stored.score ?? 0) <= 0 && (stored.found?.length ?? 0) === 0)) return "skipped-empty";
  const userId = run.ownerId;
  const db = getDb();
  const p = schema.progress;

  const [already] = await db
    .select({ id: p.id })
    .from(p)
    .where(and(eq(p.userId, userId), eq(p.kind, "combine"), sql`${p.result}->>'runId' = ${run.id}`))
    .limit(1);
  if (already) return "skipped-already-banked";

  // A daily day keeps the result the player already has (one per day).
  let writeResult = (stored.score ?? 0) > 0 || run.mode === "daily";
  if (run.mode === "daily" && run.dailyKey) {
    const [sameDay] = await db
      .select({ id: p.id })
      .from(p)
      .where(and(eq(p.userId, userId), eq(p.kind, "combine"), sql`${p.result}->>'daily' = ${run.dailyKey}`))
      .limit(1);
    if (sameDay) writeResult = false;
    // The player is already playing that day again: their finds come
    // back, but a result now would cut the new run short.
    const r = schema.combineRuns;
    const [replaying] = await db
      .select({ id: r.id })
      .from(r)
      .where(
        and(
          eq(r.ownerKind, "user"),
          eq(r.ownerId, userId),
          eq(r.mode, "daily"),
          eq(r.dailyKey, run.dailyKey),
          eq(r.status, "active"),
          sql`${r.id} <> ${run.id}`,
        ),
      )
      .limit(1);
    if (replaying) writeResult = false;
  }
  if (opts.dryRun) return writeResult ? "banked" : "discoveries-only";

  try {
    if (writeResult) {
      const season = await loadSeason(run.theme);
      await db.insert(p).values({
        id: randomUUID(),
        userId,
        kind: "combine",
        ref: run.theme,
        result: bankedResult(run, stored, {
          reason: opts.reason,
          season,
          scoreSeason: opts.scoreSeason ?? seasonForRun(run),
        }),
      });
    }
    await writeDiscoveriesFromState(userId, stored);
    return writeResult ? "banked" : "discoveries-only";
  } catch (err) {
    console.error(`[run-bank] banking run ${run.id} failed:`, err);
    return "failed";
  }
}

/** Bank each run (sequentially; these are rare, small batches). */
export async function bankRuns(runs: CombineRun[], opts: BankOptions): Promise<Record<BankOutcome, number>> {
  const tally: Record<BankOutcome, number> = {
    banked: 0,
    "discoveries-only": 0,
    "skipped-guest": 0,
    "skipped-empty": 0,
    "skipped-already-banked": 0,
    failed: 0,
  };
  for (const r of runs) tally[await bankRun(r, opts)]++;
  return tally;
}
