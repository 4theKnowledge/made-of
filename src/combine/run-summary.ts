/**
 * One active Combine run as "continue a run" shows it (T-0578): the slot
 * (mode, theme, day), the score and moves so far and, for a daily, how
 * much of the core list is found. Never the seed or the state (D14): the
 * client resumes the slot through /runs/start, which answers with the thin
 * view. Shared by `GET /api/combine/runs/active?view=thin` and `/api/home`.
 */

import type { z } from "zod";
import type { RunSummary as RunSummarySchema } from "@made-of/contract/combine-runs";
import type { CombineRun } from "@/db/schema";

export type RunSummary = z.infer<typeof RunSummarySchema>;

const count = (v: unknown): number | null => (Array.isArray(v) ? v.length : null);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

export function runSummary(row: CombineRun): RunSummary {
  const state = (row.stateJson ?? {}) as Record<string, unknown>;
  const daily = row.mode === "daily";
  const of = daily ? count(state.manifest) : null;
  return {
    runId: row.id,
    mode: row.mode as RunSummary["mode"],
    theme: row.theme,
    dailyKey: row.dailyKey || null,
    score: num(state.score),
    moves: Math.floor(num(state.moves)),
    found: daily && of != null ? (count(state.manifestFound) ?? 0) : null,
    of,
    engineVersion: row.engineVersion,
    startedAt: row.startedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}
