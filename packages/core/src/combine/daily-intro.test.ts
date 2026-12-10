import { describe, expect, it } from "vitest";
import {
  dailyIntroCells,
  dailyIntroGoal,
  dailyIntroKicker,
  dailyPlayedCells,
  dailyResultLine,
  recordShareSummary,
  type DailyIntroResult,
} from "./daily-intro";
import { dailyShare } from "./share";

const result = (over: Partial<DailyIntroResult> = {}): DailyIntroResult => ({
  turns: 21,
  coreFound: 8,
  coreSize: 8,
  bonusFound: 1,
  bonusSize: 3,
  score: 50,
  made: 14,
  durationMs: 60_000,
  ...over,
});

describe("daily intro copy", () => {
  it("kicker carries the number and date", () => {
    expect(dailyIntroKicker("2026-12-11")).toBe("Daily Combine #46 · Fri 11 Dec");
  });

  it("goal counts the core list, never names it", () => {
    expect(dailyIntroGoal(8)).toBe("Find the 8 core items");
    expect(dailyIntroGoal(1)).toBe("Find the 1 core item");
    expect(dailyIntroGoal(0)).toBe("Ready?");
  });

  it("result line", () => {
    expect(dailyResultLine(result())).toBe("8 / 8 found in 21 turns.");
    expect(dailyResultLine(result({ turns: 1 }))).toBe("8 / 8 found in 1 turn.");
  });

  it("cells: streak, best, and yesterday as turns, found or a dash", () => {
    const streak = { current: 3, best: 5 };
    expect(dailyIntroCells({ streak, today: null, yesterday: result() })).toEqual([
      { big: "3", label: "day streak" },
      { big: "5", label: "best streak" },
      { big: "21", label: "turns yesterday" },
    ]);
    expect(dailyIntroCells({ streak, today: null, yesterday: result({ coreFound: 5 }) })[2]).toEqual({
      big: "5/8",
      label: "found yesterday",
    });
    expect(dailyIntroCells({ streak, today: null, yesterday: result({ turns: 1 }) })[2].label).toBe("turn yesterday");
    expect(dailyIntroCells({ streak, today: null, yesterday: null })[2]).toEqual({ big: "—", label: "yesterday" });
  });

  it("played cells", () => {
    expect(dailyPlayedCells(result())).toEqual([
      { big: "21", label: "turns" },
      { big: "8/8", label: "core found" },
      { big: "1/3", label: "bonus" },
    ]);
    expect(dailyPlayedCells(result({ turns: 1, bonusSize: 0 }))).toEqual([
      { big: "1", label: "turn" },
      { big: "8/8", label: "core found" },
      { big: "—", label: "bonus" },
    ]);
  });

  it("a record shares like the in-game daily share", () => {
    const s = recordShareSummary("2026-12-11", result());
    expect(s).toMatchObject({ key: "2026-12-11", coreFound: 8, coreSize: 8, turns: 21, best: null });
    expect(dailyShare(s).text).toContain("Daily");
  });
});
