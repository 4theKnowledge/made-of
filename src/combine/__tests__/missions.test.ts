import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import { HELPER_CAP, LEVEL_UP_HELPERS, newGame, reduce, type GameState } from "../engine";
import { MISSION_SLOTS, MISSIONS_PER_LEVEL, advanceMission, type Mission } from "../missions";

const everything = buildThemeBundle(buildSnapshot(toRows(loadKnowledgeBase())), "everything");

function fresh(seed: number, extra: Parameters<typeof newGame>[2] = {}): GameState {
  return newGame("everything", everything, { seed, size: 6, ...extra }).state;
}

describe("endless missions (T-0458)", () => {
  it("deals three missions in endless only", () => {
    const s = fresh(1);
    expect(s.missions).toHaveLength(MISSION_SLOTS);
    expect(fresh(1, { mode: "fast" }).missions).toBeNull();
    expect(fresh(1, { daily: "2026-12-09" }).missions).toBeNull();
    expect(fresh(1, { missions: false }).missions).toBeNull();
  });

  it("is deterministic for a seed", () => {
    expect(fresh(7).missions).toEqual(fresh(7).missions);
  });

  it("never shows two missions for the same target", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const ts = fresh(seed).missions!.map((m) => m.target).filter(Boolean);
      expect(new Set(ts).size).toBe(ts.length);
    }
  });

  it("make missions target something the player can make from raw parts or known items", () => {
    const base = new Set(everything.base);
    for (let seed = 1; seed <= 40; seed++) {
      const s = fresh(seed);
      const ok = new Set([...base, ...s.board.filter((x): x is string => x != null)]);
      for (const m of s.missions!) {
        if (m.kind !== "make") continue;
        const makeable = everything.recipes.some((r) => r.out === m.target && r.all.every((x) => ok.has(x)));
        expect(makeable).toBe(true);
      }
    }
  });

  it("advances by kind", () => {
    const mk = (kind: Mission["kind"], target: string | null, need = 1): Mission =>
      ({ id: 1, kind, target, need, have: 0, reward: 100, helper: null, dealtAt: 0, turns: null });
    const out = everything.recipes[0].out;
    const kind = everything.items.get(out)!.kind;
    expect(advanceMission(mk("make", out), everything, { out, uniqueFind: false, mult: 1, shipped: false })).toBe(true);
    expect(advanceMission(mk("make", "other"), everything, { out, uniqueFind: false, mult: 1, shipped: false })).toBe(false);
    expect(advanceMission(mk("kind", kind, 2), everything, { out, uniqueFind: false, mult: 1, shipped: false })).toBe(true);
    const finished = [...everything.terminal].find((x) => ["object", "food", "tool"].includes(everything.items.get(x)?.kind ?? ""))!;
    const natural = [...everything.terminal].find((x) => ["cosmic", "living"].includes(everything.items.get(x)?.kind ?? ""));
    expect(advanceMission(mk("ship", null, 2), everything, { out: finished, uniqueFind: false, mult: 1, shipped: true })).toBe(true);
    if (natural) {
      expect(advanceMission(mk("ship", null, 2), everything, { out: natural, uniqueFind: false, mult: 1, shipped: true })).toBe(false);
    }
    expect(advanceMission(mk("chain", null), everything, { out, uniqueFind: false, mult: 1, shipped: false })).toBe(false);
    expect(advanceMission(mk("chain", null), everything, { out, uniqueFind: false, mult: 2, shipped: false })).toBe(true);
    expect(advanceMission(mk("fresh", null, 3), everything, { out, uniqueFind: true, mult: 1, shipped: false })).toBe(true);
  });

  it("costs a life when a mission runs out of turns, and ends the run on the last", () => {
    const s = fresh(11);
    expect(s.lives).toBe(3);
    const m = s.missions![0];
    s.lives = 1;
    s.moves = m.dealtAt + (m.turns ?? 0);
    // Any organic move runs afterMove: place a tray tile on an empty cell.
    const slot = s.tray.findIndex((t) => t != null);
    const cell = s.board.findIndex((v) => v == null);
    const res = reduce(s, everything, { type: "place", slot, cell });
    expect(res.events.some((e) => e.type === "mission-failed")).toBe(true);
    expect(res.state.lives).toBe(0);
    expect(res.state.over).toBe(true);
  });

  it("gives a life back on level up, up to three", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const s = fresh(seed);
      const m = s.missions!.find((x) => x.kind === "make");
      const r = m && everything.recipes.find((x) => x.out === m.target && x.all.length === 2);
      if (!m || !r) continue;
      s.board.fill(null);
      s.crumb.fill(null);
      s.board[0] = r.all[0];
      s.tray = [r.all[1], null, null];
      s.levelProgress = MISSIONS_PER_LEVEL - 1;
      s.lives = 2;
      const res = reduce(s, everything, { type: "place", slot: 0, cell: 1 });
      if (!res.events.some((e) => e.type === "mission-done")) continue;
      expect(res.state.lives).toBe(3);
      return;
    }
    throw new Error("no seed with a 2-part make mission");
  });

  it("pays out, replaces the card and levels up every few missions", () => {
    // Find a seed whose missions include a make target we can set up.
    for (let seed = 1; seed <= 200; seed++) {
      let s = fresh(seed);
      const m = s.missions!.find((x) => x.kind === "make");
      if (!m) continue;
      const r = everything.recipes.find((x) => x.out === m.target && x.all.length === 2);
      if (!r) continue;
      s.board.fill(null);
      s.crumb.fill(null);
      s.board[0] = r.all[0];
      s.tray = [r.all[1], null, null];
      s.levelProgress = MISSIONS_PER_LEVEL - 1;
      const before = { score: s.score, chapter: s.chapter, id: m.id };
      const res = reduce(s, everything, { type: "place", slot: 0, cell: 1 });
      if (!res.events.some((e) => e.type === "mission-done")) continue;
      s = res.state;
      expect(s.missionsDone).toBe(1);
      expect(s.missions).toHaveLength(MISSION_SLOTS);
      expect(s.missions!.some((x) => x.id === before.id)).toBe(false);
      expect(s.score).toBeGreaterThanOrEqual(before.score + m.reward);
      expect(s.chapter).toBe(before.chapter + 1);
      expect(s.levelProgress).toBe(0);
      return;
    }
    throw new Error("no seed with a 2-part make mission");
  });

  it("a returning player's make missions still come from this run's reach (T-0466)", () => {
    const base = new Set(everything.base);
    const all = [...everything.outputs];
    for (let seed = 1; seed <= 40; seed++) {
      const s = fresh(seed, { lifetimeKnown: all });
      const ok = new Set([...base, ...s.board.filter((x): x is string => x != null)]);
      for (const m of s.missions!) {
        if (m.kind !== "make") continue;
        const makeable = everything.recipes.some((r) => r.out === m.target && r.all.every((x) => ok.has(x)));
        expect(makeable).toBe(true);
      }
    }
  });

  it("level up tops up a couple of the scarcest helpers, capped (T-0466)", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const s = fresh(seed);
      const m = s.missions!.find((x) => x.kind === "make");
      const r = m && everything.recipes.find((x) => x.out === m.target && x.all.length === 2);
      if (!m || !r) continue;
      s.board.fill(null);
      s.crumb.fill(null);
      s.board[0] = r.all[0];
      s.tray = [r.all[1], null, null];
      s.levelProgress = MISSIONS_PER_LEVEL - 1;
      // Everything full except hints (0) and swaps (2).
      Object.assign(s, { mv: HELPER_CAP, clears: HELPER_CAP, shore: HELPER_CAP, pluck: HELPER_CAP, pulls: HELPER_CAP, hints: 0, swaps: 2 });
      m.helper = null;
      const res = reduce(s, everything, { type: "place", slot: 0, cell: 1 });
      const up = res.events.find((e) => e.type === "chapter-up");
      if (!up || up.type !== "chapter-up") continue;
      const g = up.grants;
      expect(g.mv + g.swap + g.clear + g.hint + g.shore + g.pluck + (g.pull ?? 0)).toBe(LEVEL_UP_HELPERS);
      // Both charges go to hints, the scarcest type.
      expect(res.state.hints).toBe(2);
      expect(res.state.swaps).toBe(2);
      expect(res.state.mv).toBe(HELPER_CAP);
      return;
    }
    throw new Error("no seed with a 2-part make mission");
  });

  it("wipe keeps the level and mission progress (T-0564)", () => {
    let s = fresh(3);
    s.chapter = 3;
    s.levelProgress = 1;
    s.hints = 1;
    s = reduce(s, everything, { type: "wipe-board" }).state;
    expect(s.chapter).toBe(3);
    expect(s.levelProgress).toBe(1);
    expect(s.hints).toBe(0);
  });
});
