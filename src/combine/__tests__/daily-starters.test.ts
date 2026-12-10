import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import { DAILY_STARTERS, newGame } from "../engine";
import { dealTray } from "../deal";
import { makeRng } from "../rng";
import { chainKey, computeDifficultyAsync } from "../manifest-solver";
import type { ThemeBundle } from "../types";
import type { CombineRecipe } from "@made-of/core/combine/types";

const snapshot = buildSnapshot(toRows(loadKnowledgeBase()));
const bundle = buildThemeBundle(snapshot, "everything", 0, "daily", null);
const days = Array.from({ length: 20 }, (_, i) => `2026-03-${String(i + 1).padStart(2, "0")}`);

describe("daily starting board (T-0391)", () => {
  it("places DAILY_STARTERS non-terminal tiles, recorded on state.starters", () => {
    for (const day of days.slice(0, 5)) {
      const { state } = newGame("everything", bundle, { mode: "daily", daily: day, size: 6 });
      const onBoard = state.board.filter((x): x is string => x != null);
      expect(state.starters).toHaveLength(DAILY_STARTERS);
      expect([...onBoard].sort()).toEqual([...state.starters].sort());
      expect(new Set(state.starters).size).toBe(state.starters.length);
      for (const id of state.starters) expect(bundle.ingredients.has(id)).toBe(true);
    }
  });

  it("isn't biased to base tiles: starters vary widely across days", () => {
    const base = new Set(bundle.base);
    const seen = new Set<string>();
    let baseCount = 0;
    let total = 0;
    for (const day of days) {
      const { state } = newGame("everything", bundle, { mode: "daily", daily: day, size: 6 });
      for (const id of state.starters) {
        seen.add(id);
        total++;
        if (base.has(id)) baseCount++;
      }
    }
    // Uniform over hundreds of non-terminals: lots of distinct tiles, and
    // base tiles only at roughly their share of the pool.
    expect(seen.size).toBeGreaterThan(60);
    expect(baseCount / total).toBeLessThan(0.15);
  });

  it("is deterministic per day", () => {
    const a = newGame("everything", bundle, { mode: "daily", daily: "2026-03-01", size: 6 }).state;
    const b = newGame("everything", bundle, { mode: "daily", daily: "2026-03-01", size: 6 }).state;
    expect(a.board).toEqual(b.board);
    expect(a.tray).toEqual(b.tray);
  });

  it("endless still seeds 5 and records no starters", () => {
    const { state } = newGame("everything", bundle, { mode: "endless", seed: 123, size: 6 });
    expect(state.starters).toEqual([]);
    expect(state.board.filter((x) => x != null).length).toBeLessThanOrEqual(5);
  });
});

describe("dealer tools (T-0391)", () => {
  it("never deals a tool that's already in the hold", () => {
    const tools = [...bundle.tools];
    expect(tools.length).toBeGreaterThan(0);
    for (let s = 0; s < 40; s++) {
      const hold = tools.slice(0, 4);
      const tray: Array<string | null> = [null, null, null];
      dealTray({
        bundle,
        board: Array(36).fill(null),
        tray,
        size: 6,
        rng: makeRng(1000 + s),
        found: [],
        starters: tools,
        hold,
      });
      for (const t of tray) if (t) expect(hold.includes(t)).toBe(false);
    }
  });
});

describe("incremental difficulty (T-0391)", () => {
  const r = (out: string, all: string[], band = 1) =>
    ({ id: `${out}:${all.join("+")}`, out, all, with: [], band, lvl: 0 }) as unknown as CombineRecipe;
  const mini = (recipes: CombineRecipe[]): ThemeBundle =>
    ({ ...bundle, recipes, outputs: new Set(recipes.map((x) => x.out)) }) as ThemeBundle;

  it("chainKey changes only when a recipe in the item's own chain changes", () => {
    const a = mini([r("b", ["x", "y"]), r("c", ["b", "z"]), r("q", ["x", "w"])]);
    const editedOther = mini([r("b", ["x", "y"]), r("c", ["b", "z"]), r("q", ["x", "v"])]);
    const editedChain = mini([r("b", ["x", "v"]), r("c", ["b", "z"]), r("q", ["x", "w"])]);
    expect(chainKey(editedOther, "c")).toBe(chainKey(a, "c"));
    expect(chainKey(editedChain, "c")).not.toBe(chainKey(a, "c"));
  });

  it("reuses entries whose chain is unchanged and measures the rest", async () => {
    const ids = [...bundle.outputs].slice(0, 6);
    const previous = new Map(
      ids.slice(0, 5).map((id) => [id, { solved: 6, seeds: 6, turns: 42, chain: chainKey(bundle, id) }] as const),
    );
    const sub = { ...bundle, outputs: new Set(ids) } as ThemeBundle;
    const { map, reused, measured } = await computeDifficultyAsync(sub, "everything", undefined, previous);
    expect(reused).toBe(5);
    expect(measured).toBe(1);
    expect(map.get(ids[0])?.turns).toBe(42);
    expect(map.get(ids[5])?.chain).toBe(chainKey(bundle, ids[5]));
  }, 120_000);
  it("never reuses a stale entry, even with a matching chain (T-0392)", async () => {
    const id = [...bundle.outputs][0];
    const previous = new Map([[id, { solved: 6, seeds: 6, turns: 1, chain: chainKey(bundle, id), stale: true }]]);
    const sub = { ...bundle, outputs: new Set([id]) } as ThemeBundle;
    const { reused, measured, map } = await computeDifficultyAsync(sub, "everything", undefined, previous);
    expect(reused).toBe(0);
    expect(measured).toBe(1);
    expect(map.get(id)?.stale).toBeUndefined();
  }, 120_000);

  it("stops at the deadline and reports complete: false (T-0392)", async () => {
    const { complete, map } = await computeDifficultyAsync(bundle, "everything", undefined, undefined, {
      deadline: Date.now() - 1,
    });
    expect(complete).toBe(false);
    expect(map.size).toBe(0);
  });
});
