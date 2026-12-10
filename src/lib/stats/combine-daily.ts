// Pure aggregator for the Combine daily intro (T-0582): the player's streak
// and their result on a given day and the day before, from their daily
// `progress` rows (kind='combine', result.daily = day key). Rows are written
// by src/combine/progress-writer.ts; counts only, never the day's items.

import { shiftDay } from "@made-of/core/combine/daily-window";

export type CombineDailyRow = {
  result: {
    daily?: string | null;
    turns?: number;
    manifestFound?: number;
    manifestSize?: number;
    bonusFound?: number;
    bonusSize?: number;
    score?: number;
    made?: number;
    durationMs?: number | null;
  };
};

export type CombineDailyResult = {
  /** Turns at core completion, else total turns: what the leaderboard ranks. */
  turns: number;
  coreFound: number;
  coreSize: number;
  bonusFound: number;
  bonusSize: number;
  score: number;
  made: number;
  durationMs: number | null;
};

export type CombineDailyRecord = {
  /** Consecutive days with the core list completed, ending `day` or the day
   *  before; a day played without completing the core breaks it, as does a
   *  gap (the same rule as Link's solved-day streak). */
  streak: { current: number; best: number };
  /** The player's result for `day`, if they've finished it. */
  today: CombineDailyResult | null;
  /** The player's result for the day before `day`. */
  yesterday: CombineDailyResult | null;
};

const DAY_MS = 86_400_000;
const dayNum = (key: string) => Math.round(Date.parse(`${key}T00:00:00Z`) / DAY_MS);
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

function toResult(r: CombineDailyRow["result"]): CombineDailyResult {
  return {
    turns: n(r.turns),
    coreFound: n(r.manifestFound),
    coreSize: n(r.manifestSize),
    bonusFound: n(r.bonusFound),
    bonusSize: n(r.bonusSize),
    score: n(r.score),
    made: n(r.made),
    durationMs: typeof r.durationMs === "number" ? r.durationMs : null,
  };
}

const complete = (r: CombineDailyResult) => r.coreSize > 0 && r.coreFound >= r.coreSize;

/** The better of two results for one day: complete beats not, then fewer
 *  turns, then more found (admins can replay a day, so a day can hold more
 *  than one row). */
function better(a: CombineDailyResult, b: CombineDailyResult): CombineDailyResult {
  if (complete(a) !== complete(b)) return complete(a) ? a : b;
  if (complete(a)) {
    if (a.turns !== b.turns) return a.turns < b.turns ? a : b;
    return a.bonusFound >= b.bonusFound ? a : b;
  }
  return a.coreFound >= b.coreFound ? a : b;
}

export function computeCombineDailyRecord(rows: readonly CombineDailyRow[], day: string): CombineDailyRecord {
  const byDay = new Map<string, CombineDailyResult>();
  for (const row of rows) {
    const key = row.result.daily;
    if (typeof key !== "string" || !Number.isFinite(dayNum(key))) continue;
    const r = toResult(row.result);
    const prev = byDay.get(key);
    byDay.set(key, prev ? better(prev, r) : r);
  }

  const solvedDays = [...byDay.entries()]
    .filter(([, r]) => complete(r))
    .map(([k]) => dayNum(k))
    .sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let prev: number | null = null;
  for (const d of solvedDays) {
    run = prev != null && d === prev + 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  // Days after `day` (a player ahead of the day asked about) don't count.
  const upTo = solvedDays.filter((d) => d <= dayNum(day));
  let current = 0;
  const last = upTo.at(-1);
  if (last != null && last >= dayNum(day) - 1) {
    current = 1;
    for (let i = upTo.length - 1; i > 0 && upTo[i - 1] === upTo[i] - 1; i--) current++;
  }

  return {
    streak: { current, best },
    today: byDay.get(day) ?? null,
    yesterday: byDay.get(shiftDay(day, -1)) ?? null,
  };
}
