import { describe, expect, it } from "vitest";
import { computeLinkStats, type LinkRow } from "./link";

const solve = (ref: string, moves = 7, par = 7, hints = 0): LinkRow => ({
  ref,
  result: { moves, par, hints },
});
const gaveUp = (ref: string): LinkRow => ({ ref, result: { gaveUp: true, moves: 3, par: 7 } });

describe("computeLinkStats (T-0476)", () => {
  it("is empty with no rows", () => {
    expect(computeLinkStats([], "2026-12-10")).toEqual({
      played: 0,
      solved: 0,
      gaveUp: 0,
      atPar: 0,
      noHints: 0,
      currentStreak: 0,
      bestStreak: 0,
      avgOverPar: null,
    });
  });

  it("counts solves, par, hints and the average over par", () => {
    const s = computeLinkStats(
      [solve("2026-12-08", 7), solve("2026-12-09", 9, 7, 1), gaveUp("2026-12-10")],
      "2026-12-10",
    );
    expect(s).toMatchObject({ played: 3, solved: 2, gaveUp: 1, atPar: 1, noHints: 1, avgOverPar: 1 });
  });

  it("runs streaks over consecutive solved days; a give-up or gap breaks them", () => {
    const rows = [
      solve("2026-12-01"),
      solve("2026-12-02"),
      solve("2026-12-03"),
      gaveUp("2026-12-04"),
      solve("2026-12-05"),
      solve("2026-12-07"),
      solve("2026-12-08"),
      solve("2026-12-09"),
    ];
    expect(computeLinkStats(rows, "2026-12-10")).toMatchObject({ bestStreak: 3, currentStreak: 3 });
    // Two days on without a solve: the current streak is gone, best stays.
    expect(computeLinkStats(rows, "2026-12-11")).toMatchObject({ currentStreak: 0, bestStreak: 3 });
  });

  it("counts an unranked solve as solved and for the streak, not for par or hints (T-0508)", () => {
    const unranked: LinkRow = { ref: "2026-12-10", result: { moves: 7, par: 7, hints: 0, ranked: false } };
    const s = computeLinkStats([solve("2026-12-09", 9, 7, 1), unranked], "2026-12-10");
    expect(s).toMatchObject({ played: 2, solved: 2, currentStreak: 2, atPar: 0, noHints: 0, avgOverPar: 2 });
  });

  it("keeps a streak alive for a player on tomorrow's day", () => {
    expect(
      computeLinkStats([solve("2026-12-10"), solve("2026-12-11")], "2026-12-10").currentStreak,
    ).toBe(2);
  });
});
