/**
 * Precomputed daily schedule: pure helpers. One `DailyPayload` per
 * (theme, day), stored in `combine_dailies.payload` as frozen jsonb. The
 * DB glue lives in daily-schedule-db.ts; the solver in manifest-solver.ts.
 */

import { dailySeed } from "./rng";
import type { DailyConfig } from "./daily-config";

/** Frozen snapshot of one day's daily for one theme. */
export interface DailyPayload {
  version: 1;
  /** Copy of the daily config at generation time, so past days stay
   *  stable when the admin later edits the config. */
  config: DailyConfig;
  /** Legacy (T-0382): guest-of-the-day output ids. Always written empty;
   *  old rows may still carry ids, which the runtime ignores. */
  guestOutputIds: string[];
  /** Game RNG seed, the same for every player on the day. Always
   *  `dailySeed(day)` today; stored so the policy can change later
   *  without rewriting history. */
  seed: number;
  /** Core find list: finding every item wins the daily. Empty means "no
   *  daily today" (the picker shows "Check back tomorrow"). */
  manifest: string[];
  /** Bonus items (T-0383): optional, harder, each adds score when found.
   *  Absent on rows written before tiering. */
  bonus?: string[];
  /** Solver diagnostics for the admin schedule table. */
  meta?: {
    /** Turns the verification sim needed for the core, or null for a
     *  hand-curated manifest. */
    turnsToSolve: number | null;
    /** "cluster" | "flat" sampler, or "explicit" for hand-curated. */
    source: "cluster" | "flat" | "explicit";
    /** Reroll salt used, if any. */
    salt?: number;
    /** Configured core size when the solver had to use a smaller one. */
    reducedFrom?: number;
  };
  /** When this payload was produced. Informational only. */
  generatedAt: string;
}

/** Assemble a payload for `day`. */
export function makePayload(args: {
  day: string;
  config: DailyConfig;
  manifest: string[];
  bonus?: string[];
  meta?: DailyPayload["meta"];
  seed?: number;
}): DailyPayload {
  return {
    version: 1,
    config: args.config,
    guestOutputIds: [],
    seed: args.seed ?? dailySeed(args.day),
    manifest: args.manifest,
    bonus: args.bonus ?? [],
    ...(args.meta ? { meta: args.meta } : {}),
    generatedAt: new Date().toISOString(),
  };
}

/** Every item a payload asks players to find (core then bonus). */
export function payloadItems(p: DailyPayload): string[] {
  return [...(p.manifest ?? []), ...(p.bonus ?? [])];
}

/** outputId → most recent day it was served (core or bonus), over rows
 *  strictly before `before`. */
export function lastServedBefore(
  rows: Array<{ day: string; payload: DailyPayload }>,
  before: string,
): Map<string, string> {
  const map = new Map<string, string>();
  const sorted = rows
    .filter((r) => r.day < before)
    .slice()
    .sort((a, b) => a.day.localeCompare(b.day));
  for (const row of sorted) {
    for (const id of payloadItems(row.payload)) map.set(id, row.day);
  }
  return map;
}

/** Days-since-last-served for `day`, from a `lastServedBefore` map.
 *  Entries served on or after `day` are skipped. */
export function rotationFor(history: Map<string, string>, day: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, served] of history) {
    const delta = daysBetween(served, day);
    if (delta > 0) out.set(id, delta);
  }
  return out;
}

/** Days in [from, from + count) with no row in `existing`, in order.
 *  The nightly top-up uses this to keep the window full and backfill
 *  holes left by failed days. */
export function missingDays(existing: Iterable<string>, from: string, count: number): string[] {
  const have = new Set(existing);
  return dayRange(from, count).filter((d) => !have.has(d));
}

/** Advance a date-key by one day. Both inputs and outputs are yyyy-mm-dd.
 *  Uses UTC internally so day boundaries stay consistent regardless of
 *  the server timezone. */
export function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Walk a date-key back by one day. Mirror of `nextDay`. */
export function prevDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** `count` consecutive day keys starting at `startDay` (inclusive). */
export function dayRange(startDay: string, count: number): string[] {
  const out: string[] = [];
  let cur = startDay;
  for (let i = 0; i < count; i++) {
    out.push(cur);
    cur = nextDay(cur);
  }
  return out;
}

/** Whole-day delta between two yyyy-mm-dd keys (UTC). Positive means `b`
 *  is after `a`. */
export function daysBetween(a: string, b: string): number {
  const da = new Date(`${a}T00:00:00Z`).getTime();
  const db = new Date(`${b}T00:00:00Z`).getTime();
  return Math.round((db - da) / 86400000);
}
