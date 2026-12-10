/**
 * Cached per-item difficulty for the daily manifest solver (T-0380).
 *
 * Measuring difficulty runs several seeded sims per item: minutes of CPU
 * for a full theme. It only depends on the daily bundle, so it's cached
 * three ways, keyed on `difficultyKey(bundle, theme)`:
 *   1. in memory (this process),
 *   2. in `combine_difficulty` (survives deploys),
 *   3. otherwise computed once, asynchronously, yielding between sims
 *      so the single instance keeps serving requests. Concurrent callers
 *      share one in-flight compute. Entries from the previous stored map
 *      (same measurement settings) are reused for items whose build chain
 *      didn't change, so a typical KB edit re-simulates only a few items.
 */

import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import {
  computeDifficultyAsync,
  difficultyKey,
  difficultySettingsKey,
  type DifficultyEntry,
  type DifficultyMap,
} from "./manifest-solver";
import type { ThemeBundle } from "./types";
import type { ThemeKey } from "@made-of/core/combine/types";

interface Inflight {
  key: string;
  done: number;
  total: number;
  hasPrevious: boolean;
  promise: Promise<DifficultyMap>;
}

const memory = new Map<string, { key: string; map: DifficultyMap; computedAt: Date }>();
const inflight = new Map<string, Inflight>();

export type DifficultyStatus =
  | { state: "ready"; computedAt: string; items: number }
  | {
      state: "computing";
      done: number;
      total: number;
      /** Whether an older measurement exists that builds can use meanwhile. */
      hasPrevious: boolean;
    }
  | { state: "missing" };

function fromJson(entries: unknown): DifficultyMap {
  const map: DifficultyMap = new Map();
  for (const [id, e] of Object.entries(entries as Record<string, DifficultyEntry>)) {
    map.set(id, { solved: e.solved, seeds: e.seeds, turns: e.turns, ...(e.chain ? { chain: e.chain } : {}) });
  }
  return map;
}

async function loadFromDb(theme: ThemeKey, key: string): Promise<boolean> {
  const [row] = await getDb()
    .select()
    .from(schema.combineDifficulty)
    .where(eq(schema.combineDifficulty.themeCode, theme))
    .limit(1);
  if (!row || row.key !== key) return false;
  memory.set(theme, { key, map: fromJson(row.entries), computedAt: row.computedAt });
  return true;
}

/** Status without starting anything. */
export async function difficultyStatus(
  bundle: ThemeBundle,
  theme: ThemeKey,
): Promise<DifficultyStatus> {
  const key = difficultyKey(bundle, theme);
  const mem = memory.get(theme);
  if ((mem && mem.key === key) || (await loadFromDb(theme, key))) {
    const m = memory.get(theme)!;
    return { state: "ready", computedAt: m.computedAt.toISOString(), items: m.map.size };
  }
  const job = inflight.get(theme);
  if (job && job.key === key) {
    return { state: "computing", done: job.done, total: job.total, hasPrevious: job.hasPrevious };
  }
  return { state: "missing" };
}

/** Kick off a compute in the background if one is needed. Returns the
 *  status right after (ready, or computing). Never throws; a failed
 *  compute is logged and the next call retries. */
export async function warmDifficulty(
  bundle: ThemeBundle,
  theme: ThemeKey,
): Promise<DifficultyStatus> {
  const status = await difficultyStatus(bundle, theme);
  if (status.state !== "missing") return status;
  ensureDifficulty(bundle, theme).catch((err) => {
    console.error(`[difficulty] compute failed for ${theme}:`, err);
  });
  return (await difficultyStatus(bundle, theme));
}

/** A difficulty map to sample with right now, without waiting on a
 *  compute:
 *   - the fresh map for this bundle, if cached (`fresh: true`);
 *   - otherwise the theme's last stored map (`fresh: false`) while a
 *     fresh compute warms in the background. A stale map is still a good
 *     guide for *picking* items; every day is verified against the real
 *     bundle by the sim, so correctness doesn't depend on it;
 *   - `null` when the theme has never been measured (a compute is
 *     started; callers report "computing" or await `ensureDifficulty`). */
export async function difficultyForUse(
  bundle: ThemeBundle,
  theme: ThemeKey,
): Promise<{ map: DifficultyMap; fresh: boolean; status: DifficultyStatus } | null> {
  const status = await warmDifficulty(bundle, theme);
  if (status.state === "ready") return { map: memory.get(theme)!.map, fresh: true, status };
  const mem = memory.get(theme);
  if (mem) return { map: mem.map, fresh: false, status };
  const [row] = await getDb()
    .select()
    .from(schema.combineDifficulty)
    .where(eq(schema.combineDifficulty.themeCode, theme))
    .limit(1);
  if (row) return { map: fromJson(row.entries), fresh: false, status };
  return null;
}

/** The difficulty map for this bundle: from memory, the DB, or a fresh
 *  (shared, non-blocking) compute. */
export async function ensureDifficulty(
  bundle: ThemeBundle,
  theme: ThemeKey,
): Promise<DifficultyMap> {
  const key = difficultyKey(bundle, theme);
  const mem = memory.get(theme);
  if (mem && mem.key === key) return mem.map;
  if (await loadFromDb(theme, key)) return memory.get(theme)!.map;

  const existing = inflight.get(theme);
  if (existing && existing.key === key) return existing.promise;

  const hasPrevious = await hasStoredRow(theme);
  // Another caller may have started the same compute while we read.
  const raced = inflight.get(theme);
  if (raced && raced.key === key) return raced.promise;

  const job: Inflight = {
    key,
    done: 0,
    total: bundle.outputs.size,
    hasPrevious,
    promise: Promise.resolve(new Map()),
  };
  job.promise = computeAndStoreDifficulty(bundle, theme, {
    onProgress: (done, total) => {
      job.done = done;
      job.total = total;
    },
  })
    .then((r) => r.map)
    .finally(() => {
      if (inflight.get(theme) === job) inflight.delete(theme);
    });
  inflight.set(theme, job);
  return job.promise;
}

async function hasStoredRow(theme: ThemeKey): Promise<boolean> {
  const [row] = await getDb()
    .select({ key: schema.combineDifficulty.key })
    .from(schema.combineDifficulty)
    .where(eq(schema.combineDifficulty.themeCode, theme))
    .limit(1);
  return !!row;
}

/** Suffix marking a stored row as an unfinished compute. A partial row's
 *  key never equals a bundle key, so it's never treated as fresh, but its
 *  entries are reused by the next compute and usable by builds. */
const PARTIAL = "~partial";

/** Measure and store the theme's difficulty, reusing what it can:
 *  - entries from the stored row measured under the same settings, whose
 *    build chain is unchanged (incremental remeasure);
 *  - with `budgetMs`, stops at the deadline and saves what it has as a
 *    partial row (the next compute, at runtime or the next deploy, picks
 *    up from there).
 *  Progress is checkpointed to the DB every 25 newly measured items. In a
 *  partial save, items not yet re-measured keep their previous entry
 *  marked `stale`, so builds that fall back to the stored map don't lose
 *  them. Used by `ensureDifficulty` and the predeploy script. */
export async function computeAndStoreDifficulty(
  bundle: ThemeBundle,
  theme: ThemeKey,
  opts: { budgetMs?: number; onProgress?: (done: number, total: number) => void } = {},
): Promise<{ map: DifficultyMap; complete: boolean; reused: number; measured: number; ms: number }> {
  const t0 = Date.now();
  const key = difficultyKey(bundle, theme);
  const [prevRow] = await getDb()
    .select()
    .from(schema.combineDifficulty)
    .where(eq(schema.combineDifficulty.themeCode, theme))
    .limit(1);
  const settings = difficultySettingsKey(theme);
  const prevEntries = prevRow ? fromJson(prevRow.entries) : undefined;
  const sameSettings = !!prevRow && prevRow.key.split(".")[0] === settings;
  const previous = sameSettings ? prevEntries : undefined;

  const save = async (map: DifficultyMap, complete: boolean) => {
    const out = new Map(map);
    if (!complete && prevEntries) {
      for (const [id, e] of prevEntries) {
        if (!out.has(id) && bundle.outputs.has(id)) out.set(id, { ...e, stale: true });
      }
    }
    const rowKey = complete ? key : `${key}${PARTIAL}`;
    const entries = Object.fromEntries(out);
    const computedAt = new Date();
    await getDb()
      .insert(schema.combineDifficulty)
      .values({ themeCode: theme, key: rowKey, entries, computedAt })
      .onConflictDoUpdate({
        target: schema.combineDifficulty.themeCode,
        set: { key: rowKey, entries, computedAt },
      });
    if (complete) memory.set(theme, { key, map: out, computedAt });
    else memory.set(theme, { key: rowKey, map: out, computedAt });
  };

  const { map, reused, measured, complete } = await computeDifficultyAsync(
    bundle,
    theme,
    opts.onProgress,
    previous,
    {
      deadline: opts.budgetMs != null ? t0 + opts.budgetMs : undefined,
      onCheckpoint: (m) => save(m, false),
    },
  );
  await save(map, complete);
  const ms = Date.now() - t0;
  console.warn(
    `[difficulty] ${complete ? "computed" : "partial"} theme=${theme} items=${map.size}/${bundle.outputs.size} reused=${reused} measured=${measured} ms=${ms}`,
  );
  return { map, complete, reused, measured, ms };
}
