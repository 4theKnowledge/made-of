import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import { newGame, reduce, type GameState } from "../engine";
import { dailySeed } from "../rng";
import { runStateDiverged } from "../state-compare";

const snapshot = buildSnapshot(toRows(loadKnowledgeBase()));
const bundle = buildThemeBundle(snapshot, "everything", 0, "daily", null);

function fresh(): GameState {
  return newGame("everything", bundle, {
    daily: "2026-01-01",
    size: 6,
    seed: dailySeed("2026-01-01"),
  }).state;
}

/** First legal tray→board placement. */
function placeOnce(s: GameState): GameState {
  const slot = s.tray.findIndex((t) => t != null);
  const cell = s.board.findIndex((c) => c == null);
  return reduce(s, bundle, { type: "place", slot, cell }).state;
}

describe("runStateDiverged (T-0411)", () => {
  it("treats two fresh dailies from the same seed as identical", () => {
    expect(runStateDiverged(fresh(), fresh())).toBe(false);
  });

  it("survives a JSON round-trip (server stores state as jsonb)", () => {
    const s = placeOnce(fresh());
    const roundTripped = JSON.parse(JSON.stringify(s)) as GameState;
    expect(runStateDiverged(s, roundTripped)).toBe(false);
  });

  it("ignores client-only fields", () => {
    const a = fresh();
    const b = { ...fresh(), newBest: true, debug: true, lastSnapshot: a };
    expect(runStateDiverged(a, b)).toBe(false);
  });

  it("flags a local save that is ahead of the server", () => {
    const server = fresh();
    const local = placeOnce(server);
    expect(runStateDiverged(local, server)).toBe(true);
  });

  it("flags a core-list difference even when counts match", () => {
    const a = fresh();
    const b = { ...fresh(), manifestFound: ["x"] };
    expect(runStateDiverged(a, b)).toBe(true);
  });
});
