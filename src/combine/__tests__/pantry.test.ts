import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import { HELPER_MIN, newGame, reduce, type GameState } from "../engine";

const snapshot = buildSnapshot(toRows(loadKnowledgeBase()));
const endlessBundle = buildThemeBundle(snapshot, "everything");
const dailyBundle = buildThemeBundle(snapshot, "everything", 0, "daily", null);
const fastBundle = buildThemeBundle(snapshot, "everything", 0, "fast");

const endless = () => newGame("everything", endlessBundle, { mode: "endless", seed: 42, size: 6 }).state;

describe("pantry (T-0393)", () => {
  it("starts with what's in play and the starting pull grant", () => {
    const s = endless();
    expect(s.pulls).toBe(HELPER_MIN.pull);
    for (const x of [...s.board, ...s.tray]) if (x) expect(s.pantry).toContain(x);
    expect(new Set(s.pantry).size).toBe(s.pantry.length);
  });

  it("lists terminal items (history) but won't pull them (T-0394)", () => {
    const s = endless();
    const terminal = [...endlessBundle.terminal][0];
    const withTerminal = { ...s, pantry: [...s.pantry, terminal] };
    expect(reduce(withTerminal, endlessBundle, { type: "pull", item: terminal }).state).toBe(withTerminal);
  });

  it("keeps growing as tiles are dealt", () => {
    let s = endless();
    const before = s.pantry.length;
    s = reduce({ ...s, debug: true }, endlessBundle, { type: "swap" }).state;
    for (const x of s.tray) if (x) expect(s.pantry).toContain(x);
    expect(s.pantry.length).toBeGreaterThanOrEqual(before);
  });

  it("pull copies a pantry item into hold, uses a charge and a turn", () => {
    const s = endless();
    const item = s.pantry.find((x) => !endlessBundle.tools.has(x))!;
    const r = reduce(s, endlessBundle, { type: "pull", item });
    expect(r.state.hold).toContain(item);
    expect(r.state.pulls).toBe(s.pulls - 1);
    expect(r.state.moves).toBe(s.moves + 1);
  });

  it("refuses items not in the pantry, with no charges, or a full hold", () => {
    const s = endless();
    expect(reduce(s, endlessBundle, { type: "pull", item: "not-a-real-item" }).state).toBe(s);
    const item = s.pantry[0];
    expect(reduce({ ...s, pulls: 0 }, endlessBundle, { type: "pull", item }).state.hold).toEqual(s.hold);
    const full = { ...s, hold: s.hold.map(() => item) } as GameState;
    expect(reduce(full, endlessBundle, { type: "pull", item }).state).toBe(full);
  });

  it("never duplicates a tool already in play", () => {
    const s = endless();
    const tool = [...endlessBundle.tools][0];
    const withTool = { ...s, pantry: [...s.pantry, tool], board: s.board.map((x, i) => (i === 0 ? tool : x)) };
    expect(reduce(withTool, endlessBundle, { type: "pull", item: tool }).state).toBe(withTool);
  });

  it("fast mode has no pantry or pulls", () => {
    const s = newGame("everything", fastBundle, { mode: "fast", seed: 1, size: 6 }).state;
    expect(s.pantry).toEqual([]);
    expect(s.pulls).toBe(0);
    expect(reduce({ ...s, pulls: 3 }, fastBundle, { type: "pull", item: s.tray[0]! }).state.hold).toEqual(s.hold);
  });
});

describe("daily goal slot (T-0393)", () => {
  it("every dealt tray holds an ingredient of an unfound core item", () => {
    const targets = [...dailyBundle.outputs].filter((id) => !dailyBundle.base.includes(id)).slice(40, 43);
    const ingredientsOf = (t: string[]) =>
      new Set(dailyBundle.recipes.filter((r) => t.includes(r.out)).flatMap((r) => r.all));
    for (const day of ["2026-04-01", "2026-04-02", "2026-04-03"]) {
      let s = newGame("everything", dailyBundle, { mode: "daily", daily: day, size: 6, manifest: targets }).state;
      for (let k = 0; k < 5; k++) {
        const need = ingredientsOf(targets.filter((m) => !s.manifestFound.includes(m)));
        expect(s.tray.some((x) => x != null && need.has(x))).toBe(true);
        s = reduce({ ...s, debug: true }, dailyBundle, { type: "swap" }).state;
      }
    }
  });

  it("endless trays are untouched by the goal slot (no manifest)", () => {
    const a = endless();
    expect(a.manifest).toBeNull();
  });
});
