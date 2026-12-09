// Pure aggregator over Link daily `progress` rows (kind='link', ref=day).
// Rows are written by src/graph/link-runs.ts: one per player per day, the
// first result wins, and giving up writes a row with gaveUp=true (T-0476).

export type LinkRow = {
  ref: string; // day key, YYYY-MM-DD
  result: {
    moves?: number;
    par?: number;
    hints?: number;
    gaveUp?: boolean;
  };
};

export type LinkStats = {
  played: number;
  solved: number;
  gaveUp: number;
  /** Solved in par moves or fewer. */
  atPar: number;
  /** Solved without a hint. */
  noHints: number;
  /** Consecutive solved days ending today or yesterday (UTC day keys). */
  currentStreak: number;
  bestStreak: number;
  /** Mean moves over par across solves; null with no solves. */
  avgOverPar: number | null;
};

const DAY_MS = 86_400_000;
const dayNum = (key: string) => Math.round(Date.parse(`${key}T00:00:00Z`) / DAY_MS);

export function computeLinkStats(rows: readonly LinkRow[], today: string): LinkStats {
  const byDay = new Map<string, LinkRow>();
  for (const r of rows) if (!byDay.has(r.ref)) byDay.set(r.ref, r);
  const all = [...byDay.values()];
  const solvedRows = all.filter((r) => !r.result.gaveUp);

  // Streaks over solved days. A given-up day breaks the run, as does a gap.
  const solvedDays = solvedRows
    .map((r) => dayNum(r.ref))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let prev: number | null = null;
  for (const d of solvedDays) {
    run = prev != null && d === prev + 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  // The streak is still alive if the last solve was today or yesterday.
  // Days run on local time, so a player ahead of UTC can be on tomorrow.
  const last = solvedDays.at(-1);
  const current = last != null && last >= dayNum(today) - 1 ? run : 0;

  const over = solvedRows.map((r) => (r.result.moves ?? 0) - (r.result.par ?? 0));
  return {
    played: all.length,
    solved: solvedRows.length,
    gaveUp: all.length - solvedRows.length,
    atPar: over.filter((o) => o <= 0).length,
    noHints: solvedRows.filter((r) => !r.result.hints).length,
    currentStreak: current,
    bestStreak: best,
    avgOverPar: over.length ? over.reduce((a, b) => a + b, 0) / over.length : null,
  };
}
