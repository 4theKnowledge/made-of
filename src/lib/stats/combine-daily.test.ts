import { describe, expect, it } from "vitest";
import { computeCombineDailyRecord, type CombineDailyRow } from "./combine-daily";

/** A finished daily: `found` of 8 core items in `turns`. */
function day(daily: string, found: number, turns: number, extras: Partial<CombineDailyRow["result"]> = {}): CombineDailyRow {
  return {
    result: { daily, turns, manifestFound: found, manifestSize: 8, bonusFound: 0, bonusSize: 3, score: 40, made: 12, durationMs: 90_000, ...extras },
  };
}

describe("computeCombineDailyRecord", () => {
  it("nothing played: no streak, no results", () => {
    expect(computeCombineDailyRecord([], "2026-12-11")).toEqual({
      streak: { current: 0, best: 0 },
      today: null,
      yesterday: null,
    });
  });

  it("today and yesterday, as counts only", () => {
    const r = computeCombineDailyRecord([day("2026-12-10", 8, 21), day("2026-12-11", 5, 40)], "2026-12-11");
    expect(r.yesterday).toEqual({
      turns: 21,
      coreFound: 8,
      coreSize: 8,
      bonusFound: 0,
      bonusSize: 3,
      score: 40,
      made: 12,
      durationMs: 90_000,
    });
    expect(r.today?.coreFound).toBe(5);
  });

  it("streak counts completed days ending today or yesterday", () => {
    const rows = [day("2026-12-07", 8, 20), day("2026-12-08", 8, 20), day("2026-12-09", 8, 20), day("2026-12-10", 8, 20)];
    // Not played today yet: the streak is still alive.
    expect(computeCombineDailyRecord(rows, "2026-12-11").streak).toEqual({ current: 4, best: 4 });
    // A day missed: it's gone, the best stays.
    expect(computeCombineDailyRecord(rows, "2026-12-12").streak).toEqual({ current: 0, best: 4 });
  });

  it("a day played without completing the core breaks the streak", () => {
    const rows = [day("2026-12-08", 8, 20), day("2026-12-09", 6, 50), day("2026-12-10", 8, 20), day("2026-12-11", 8, 18)];
    expect(computeCombineDailyRecord(rows, "2026-12-11").streak).toEqual({ current: 2, best: 2 });
  });

  it("days after the one asked about don't count toward the current streak", () => {
    const rows = [day("2026-12-10", 8, 20), day("2026-12-12", 8, 20)];
    expect(computeCombineDailyRecord(rows, "2026-12-11").streak.current).toBe(1);
  });

  it("a replayed day keeps its best row", () => {
    const rows = [day("2026-12-11", 6, 30), day("2026-12-11", 8, 25), day("2026-12-11", 8, 22, { bonusFound: 1 })];
    const r = computeCombineDailyRecord(rows, "2026-12-11");
    expect(r.today).toMatchObject({ coreFound: 8, turns: 22, bonusFound: 1 });
  });

  it("skips rows with no day and fills missing counts with zero", () => {
    const r = computeCombineDailyRecord([{ result: { daily: null } }, { result: { daily: "2026-12-11" } }], "2026-12-11");
    expect(r.today).toEqual({ turns: 0, coreFound: 0, coreSize: 0, bonusFound: 0, bonusSize: 0, score: 0, made: 0, durationMs: null });
    expect(r.streak.current).toBe(0);
  });
});
