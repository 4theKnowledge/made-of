import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import { newGame, reduce, upgradeState, type GameState } from "../engine";

const snapshot = buildSnapshot(toRows(loadKnowledgeBase()));
const bundle = buildThemeBundle(snapshot, "everything");

const endless = (seed = 42) => newGame("everything", bundle, { mode: "endless", seed, size: 6 }).state;

/** Place tray tiles on the first empty cells: a deterministic run. */
const play = (start: GameState, steps: number) => {
  let s = start;
  for (let k = 0; k < steps && !s.over; k++) {
    const slot = s.tray.findIndex((x) => x != null);
    const cell = s.board.findIndex((x) => x == null);
    if (slot < 0 || cell < 0) break;
    s = reduce(s, bundle, { type: "place", slot, cell }).state;
    if (s.choosing) s = reduce(s, bundle, { type: "choose", outputIndex: 0 }).state;
  }
  return s;
};

/** The state without `scoreBy`, including the undo snapshot's copy. */
const strip = (s: GameState): GameState => {
  const { scoreBy: _sb, ...rest } = s;
  void _sb;
  const snap = (rest as { lastSnapshot?: GameState | null }).lastSnapshot;
  return (snap ? { ...rest, lastSnapshot: strip(snap) } : rest) as GameState;
};

const total = (s: GameState) => Object.values(s.scoreBy ?? {}).reduce((a, n) => a + (n ?? 0), 0);

describe("scoreBy (T-0716)", () => {
  it("starts empty and its sources always add up to the score", () => {
    for (const seed of [1, 7, 42, 99]) {
      let s = endless(seed);
      expect(s.scoreBy).toEqual({});
      for (let k = 0; k < 80 && !s.over; k++) {
        s = play(s, 1);
        expect(total(s)).toBe(s.score);
      }
      expect(s.score).toBeGreaterThan(0);
      expect(s.scoreBy?.moves).toBe(s.moves);
    }
  });

  it("splits a combine's points from the first-make bonus", () => {
    const s = play(endless(), 60);
    expect(s.scoreBy?.combines).toBeGreaterThan(0);
    expect(s.scoreBy?.firsts).toBeGreaterThan(0);
  });

  it("loads states saved without it and plays identically with it stripped", () => {
    const old = strip(endless());
    expect(upgradeState(old)).toBe(old);
    const a = play(endless(), 40);
    const b = play(old, 40);
    expect(a.moves).toBeGreaterThan(5);
    expect(strip(a)).toEqual(strip(b));
    // An older game's later points are still recorded, from where it resumed.
    expect(total(b)).toBe(b.score);
  });
});
