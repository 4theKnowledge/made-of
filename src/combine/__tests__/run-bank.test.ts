import { describe, expect, it } from "vitest";
import { bankedResult, seasonForRun, SEASON_2_STARTED_AT } from "../run-bank";
import type { GameState } from "../engine";

const state = (over: Partial<GameState>): GameState =>
  ({ score: 53763, made: 412, chapter: 9, moves: 1102, found: ["a", "b"], ...over }) as unknown as GameState;

describe("bankedResult (T-0619)", () => {
  const run = {
    id: "run-1",
    mode: "endless",
    dailyKey: "",
    engineVersion: 14,
    startedAt: new Date("2026-12-10T12:22:09Z"),
    updatedAt: new Date("2026-12-10T21:31:24Z"),
  };

  it("tags an endless result with the run id, reason, engine and season", () => {
    const r = bankedResult(run, state({}), { reason: "engine-bump", season: 3, scoreSeason: 2 });
    expect(r).toMatchObject({
      score: 53763,
      made: 412,
      chapter: 9,
      season: 3,
      mode: "endless",
      engineVersion: 14,
      runId: "run-1",
      bankedReason: "engine-bump",
      scoreSeason: 2,
    });
    expect(r).not.toHaveProperty("daily");
  });

  it("gives a daily its day, the daily fields and time played up to the last save", () => {
    const daily = { ...run, mode: "daily", dailyKey: "2026-12-11" };
    const r = bankedResult(daily, state({ score: 2257, moves: 324, found: ["x"] }), {
      reason: "engine-bump",
      season: 3,
      scoreSeason: 2,
    });
    expect(r.daily).toBe("2026-12-11");
    expect(r).not.toHaveProperty("scoreSeason");
    expect(r.totalTurns).toBe(324);
    expect(r.durationMs).toBe(run.updatedAt.getTime() - run.startedAt.getTime());
  });

  it("caps a daily's time at a day and leaves it null without timestamps", () => {
    const long = { ...run, mode: "daily", dailyKey: "d", updatedAt: new Date(run.startedAt.getTime() + 3 * 86_400_000) };
    expect(bankedResult(long, state({}), { reason: "x", season: 1, scoreSeason: 2 }).durationMs).toBe(86_400_000);
    const none = { ...run, mode: "daily", dailyKey: "d", startedAt: null };
    expect(bankedResult(none, state({}), { reason: "x", season: 1, scoreSeason: 2 }).durationMs).toBeNull();
  });
});

describe("seasonForRun", () => {
  it("puts runs started before missions in score season 1", () => {
    expect(seasonForRun({ createdAt: new Date(SEASON_2_STARTED_AT.getTime() - 1) })).toBe(1);
    expect(seasonForRun({ createdAt: new Date(SEASON_2_STARTED_AT.getTime() + 1) })).toBe(2);
  });
});
