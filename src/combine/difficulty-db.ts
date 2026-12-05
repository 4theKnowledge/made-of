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
import type { ThemeBundle, ThemeKey } from "./types";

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

  // Previous measurement under the same settings: reused for unchanged
  // build chains, and usable by builds while this compute runs.
  const [prevRow] = await getDb()
    .select()
    .from(schema.combineDifficulty)
    .where(eq(schema.combineDifficulty.themeCode, theme))
    .limit(1);
  const settings = difficultySettingsKey(theme);
  const previous =
    prevRow && prevRow.key.split(".")[0] === settings ? fromJson(prevRow.entries) : undefined;
  // Another caller may have started the same compute while we read.
  const raced = inflight.get(theme);
  if (raced && raced.key === key) return raced.promise;

  const job: Inflight = {
    key,
    done: 0,
    total: bundle.outputs.size,
    hasPrevious: !!prevRow,
    promise: Promise.resolve(new Map()),
  };
  job.promise = (async () => {
    const t0 = Date.now();
    const { map, reused, measured } = await computeDifficultyAsync(
      bundle,
      theme,
      (done, total) => {
        job.done = done;
        job.total = total;
      },
      previous,
    );
    const entries = Object.fromEntries(map);
    const computedAt = new Date();
    await getDb()
      .insert(schema.combineDifficulty)
      .values({ themeCode: theme, key, entries, computedAt })
      .onConflictDoUpdate({
        target: schema.combineDifficulty.themeCode,
        set: { key, entries, computedAt },
      });
    memory.set(theme, { key, map, computedAt });
    console.warn(
      `[difficulty] computed theme=${theme} items=${map.size} reused=${reused} measured=${measured} ms=${Date.now() - t0}`,
    );
    return map;
  })().finally(() => {
    if (inflight.get(theme) === job) inflight.delete(theme);
  });
  inflight.set(theme, job);
  return job.promise;
}
