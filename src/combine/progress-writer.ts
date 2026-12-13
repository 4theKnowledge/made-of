/**
 * Shared progress-row write for completed Combine runs.
 *
 * `/finish` writes progress inline on the happy path. This helper exists
 * for the rescue paths: when `/finish` would otherwise 409 (engine-version
 * mismatch or event-count drift) but the stored state is already `over`,
 * we know the run really did end during an earlier checkpoint — the
 * finish POST just raced. Write the progress row from the stored state
 * so the player lands on the leaderboard instead of seeing "rank
 * unavailable" (T-0315).
 *
 * Writes discoveries + ends the run as a side effect.
 */

import { SCORE_SEASON } from "./score-season";
import { randomUUID } from "node:crypto";
import { getDb, schema } from "@/db/client";
import type { CombineRun } from "@/db/schema";
import { writeDiscoveriesFromState } from "./discoveries-writer";
import { endRun } from "./run-store";
import { loadSeason } from "./season";
import { ENGINE_REVISION, ENGINE_VERSION, type GameState } from "./engine";

export interface FinalizeFromStoredOpts {
  /** Mark the row's engine_version in the progress result — pass
   *  `run.engineVersion` to tag legacy-engine finalizes (so the
   *  leaderboard can segment), or `ENGINE_VERSION` for current. */
  engineVersion: number;
  /** When true, stamps `legacyFinalize: true` on the result — the
   *  leaderboard includes these but UIs can tell them apart. */
  legacy?: boolean;
  /** Optional client-reported duration; the server-authoritative value
   *  (from `run.startedAt`) wins when present. */
  clientDurationMs?: number | null;
}

export interface FinalizeFromStoredResult {
  progressWritten: boolean;
  discoveriesWritten: boolean;
}

/** Finalize a run from its stored state. Caller has already verified
 *  `stored.over === true`. Idempotent at the row level (duplicate
 *  progress rows are possible if the client retries aggressively, but
 *  the leaderboard's `DISTINCT ON (user_id)` best-attempt collapses
 *  them). For the `userId === null` case (anon run), only ends the run. */
export async function finalizeFromStoredState(
  run: CombineRun,
  stored: GameState,
  userId: string | null,
  opts: FinalizeFromStoredOpts,
): Promise<FinalizeFromStoredResult> {
  await endRun(run.id);

  if (!userId) {
    return { progressWritten: false, discoveriesWritten: false };
  }

  const season = await loadSeason(run.theme);
  let durationMs: number | null = opts.clientDurationMs ?? null;
  if (run.mode === "daily" && run.startedAt) {
    const elapsed = Date.now() - run.startedAt.getTime();
    if (Number.isFinite(elapsed) && elapsed >= 0) {
      durationMs = Math.min(elapsed, 24 * 60 * 60 * 1000);
    }
  }

  const base: Record<string, unknown> = {
    score: stored.score,
    made: stored.made,
    chapter: stored.chapter,
    season,
    mode: run.mode,
    engineVersion: opts.engineVersion,
    // Additive engine revision (T-0580): informational only, never gated on.
    engineRevision: ENGINE_REVISION,
    // Lets the invalidation banker (T-0619) see this run is already banked.
    runId: run.id,
  };
  // T-0459: endless bests restart with each score season.
  if (run.mode === "endless") base.scoreSeason = SCORE_SEASON;
  // T-0723: a head start's level, for history and leaderboards.
  if (stored.startLevel && stored.startLevel > 1) base.startLevel = stored.startLevel;
  if (opts.legacy) base.legacyFinalize = true;

  const resultValue =
    run.mode === "daily"
      ? { ...base, daily: run.dailyKey || null, ...dailyResultFields(stored), durationMs }
      : base;

  let progressWritten = false;
  try {
    await getDb()
      .insert(schema.progress)
      .values({
        id: randomUUID(),
        userId,
        kind: "combine",
        ref: run.theme,
        result: resultValue,
      });
    progressWritten = true;
  } catch (err) {
    console.error("[progress-writer] progress insert failed:", err);
  }

  let discoveriesWritten = false;
  try {
    await writeDiscoveriesFromState(userId, stored);
    discoveriesWritten = true;
  } catch (err) {
    console.error("[progress-writer] discovery write failed:", err);
  }

  return { progressWritten, discoveriesWritten };
}

/** Re-export so callers don't need a direct import just to pick the
 *  current engine version when finalizing a current-engine stored state. */
export { ENGINE_VERSION };

/** Daily-specific fields on a finished run's `progress.result`. Shared by
 *  the finish route and the stale/legacy finalisers so they can't drift.
 *
 *  `turns` is what the leaderboard ranks speed on: the turn the core list
 *  was completed when it was (bonus play after that doesn't count against
 *  the player, T-0383/T-0385), otherwise total turns. `totalTurns` keeps the raw
 *  count. */
export function dailyResultFields(state: {
  moves: number;
  found: string[];
  manifest?: string[] | null;
  manifestFound?: string[];
  bonus?: string[] | null;
  bonusFound?: string[];
  coreTurns?: number | null;
}): {
  turns: number;
  totalTurns: number;
  found: number;
  manifestFound: number;
  manifestSize: number;
  bonusFound: number;
  bonusSize: number;
} {
  return {
    turns: state.coreTurns ?? state.moves,
    totalTurns: state.moves,
    found: state.found.length,
    manifestFound: state.manifestFound?.length ?? 0,
    manifestSize: state.manifest?.length ?? 0,
    bonusFound: state.bonusFound?.length ?? 0,
    bonusSize: state.bonus?.length ?? 0,
  };
}
