import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import { HELPER_MIN, newGame, reduce, upgradeState, type GameState } from "../engine";

const snapshot = buildSnapshot(toRows(loadKnowledgeBase()));
const endlessBundle = buildThemeBundle(snapshot, "everything");
const dailyBundle = buildThemeBundle(snapshot, "everything", 0, "daily", null);
const fastBundle = buildThemeBundle(snapshot, "everything", 0, "fast");

const endless = () => newGame("everything", endlessBundle, { mode: "endless", seed: 42, size: 6 }).state;

describe("history (T-0393)", () => {
  it("starts with what's in play and the starting pull grant", () => {
    const s = endless();
    expect(s.pulls).toBe(HELPER_MIN.pull);
    for (const x of [...s.board, ...s.tray]) if (x) expect(s.history).toContain(x);
    expect(new Set(s.history).size).toBe(s.history.length);
  });

  it("lists terminal items (history) but won't pull them (T-0394)", () => {
    const s = endless();
    const terminal = [...endlessBundle.terminal][0];
    const withTerminal = { ...s, history: [...s.history, terminal] };
    expect(reduce(withTerminal, endlessBundle, { type: "pull", item: terminal }).state).toBe(withTerminal);
  });

  it("keeps growing as tiles are dealt", () => {
    let s = endless();
    const before = s.history.length;
    s = reduce({ ...s, debug: true }, endlessBundle, { type: "swap" }).state;
    for (const x of s.tray) if (x) expect(s.history).toContain(x);
    expect(s.history.length).toBeGreaterThanOrEqual(before);
  });

  it("pull copies a history item into hold, uses a charge and a turn", () => {
    const s = endless();
    const item = s.history.find((x) => !endlessBundle.tools.has(x))!;
    const r = reduce(s, endlessBundle, { type: "pull", item });
    expect(r.state.hold).toContain(item);
    expect(r.state.pulls).toBe(s.pulls - 1);
    expect(r.state.moves).toBe(s.moves + 1);
  });

  it("refuses items not in the history, with no charges, or a full hold", () => {
    const s = endless();
    expect(reduce(s, endlessBundle, { type: "pull", item: "not-a-real-item" }).state).toBe(s);
    const item = s.history[0];
    expect(reduce({ ...s, pulls: 0 }, endlessBundle, { type: "pull", item }).state.hold).toEqual(s.hold);
    const full = { ...s, hold: s.hold.map(() => item) } as GameState;
    expect(reduce(full, endlessBundle, { type: "pull", item }).state).toBe(full);
  });

  it("never duplicates a tool already in play", () => {
    const s = endless();
    const tool = [...endlessBundle.tools][0];
    const withTool = { ...s, history: [...s.history, tool], board: s.board.map((x, i) => (i === 0 ? tool : x)) };
    expect(reduce(withTool, endlessBundle, { type: "pull", item: tool }).state).toBe(withTool);
  });

  it("fast mode has no history or pulls", () => {
    const s = newGame("everything", fastBundle, { mode: "fast", seed: 1, size: 6 }).state;
    expect(s.history).toEqual([]);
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

describe("upgradeState (pantry → history rename)", () => {
  it("moves a legacy `pantry` list onto `history`", () => {
    const { history, ...rest } = endless();
    const legacy = { ...rest, pantry: history } as unknown as GameState;
    const up = upgradeState(legacy);
    expect(up.history).toEqual(history);
    expect("pantry" in up).toBe(false);
  });

  it("leaves a current state untouched", () => {
    const s = endless();
    expect(upgradeState(s)).toBe(s);
  });

  it("lets a legacy state keep pulling after a reduce", () => {
    const { history, ...rest } = endless();
    const legacy = { ...rest, pantry: history } as unknown as GameState;
    const pick = history[0];
    const out = reduce(legacy, endlessBundle, { type: "pull", item: pick }).state;
    expect(out.history).toEqual(expect.arrayContaining(history));
  });
});

/** Place tray tiles on the first empty cells: a deterministic run. */
const play = (start: GameState, steps: number) => {
  let s = start;
  for (let k = 0; k < steps && !s.over; k++) {
    const slot = s.tray.findIndex((x) => x != null);
    const cell = s.board.findIndex((x) => x == null);
    if (slot < 0 || cell < 0) break;
    s = reduce(s, endlessBundle, { type: "place", slot, cell }).state;
    if (s.choosing) s = reduce(s, endlessBundle, { type: "choose", outputIndex: 0 }).state;
  }
  return s;
};
/** The state without the recorded-only fields, including the undo snapshot's copy. */
const strip = (s: GameState): GameState => {
  const { historyLevel: _hl, historyTurn: _ht, ...rest } = s;
  void _hl;
  void _ht;
  const snap = (rest as { lastSnapshot?: GameState | null }).lastSnapshot;
  return (snap ? { ...rest, lastSnapshot: strip(snap) } : rest) as GameState;
};

describe("historyLevel (T-0580)", () => {
  it("records the level each item first joined the history at", () => {
    const s = endless();
    expect(Object.keys(s.historyLevel ?? {}).sort()).toEqual([...s.history].sort());
    for (const id of s.history) expect(s.historyLevel![id]).toBe(s.chapter + 1);
  });

  it("never changes an item's level on a repeat", () => {
    const s = endless();
    const id = s.history[0];
    const before = { ...s, historyLevel: { ...s.historyLevel, [id]: 99 } };
    const after = play(before, 12);
    expect(after.historyLevel![id]).toBe(99);
  });

  it("records the new level for items first had after a level-up", () => {
    const s = { ...endless(), debug: true };
    const up = reduce(s, endlessBundle, { type: "debug-set-chapter", chapter: 2 }).state;
    expect(up.chapter).toBe(2);
    for (const id of s.history) expect(up.historyLevel![id]).toBe(1);
    const fresh = up.history.filter((id) => !s.history.includes(id));
    expect(fresh.length).toBeGreaterThan(0);
    for (const id of fresh) expect(up.historyLevel![id]).toBe(3);
  });

  it("loads states saved without the field, as they are", () => {
    const old = strip(endless()) as GameState;
    expect(upgradeState(old)).toBe(old);
    expect("historyLevel" in upgradeState(old)).toBe(false);
    const next = play(old, 4);
    // Items had before the field existed carry no level; new ones do.
    for (const id of old.history) expect(next.historyLevel?.[id]).toBeUndefined();
    for (const id of next.history.filter((x) => !old.history.includes(x))) expect(next.historyLevel![id]).toBe(next.chapter + 1);
  });

  it("is score-neutral: the same run with and without the field plays identically", () => {
    const withField = endless();
    const without = strip(withField) as GameState;
    const a = play(withField, 30);
    const b = play(without, 30);
    expect(a.moves).toBeGreaterThan(5);
    expect(strip(a)).toEqual(strip(b));
    for (const k of ["score", "rng", "board", "tray", "moves", "over"] as const) expect(a[k]).toEqual(b[k]);
  });
});

describe("historyTurn (T-0692)", () => {
  it("records turn 0 for the starting tiles", () => {
    const s = endless();
    expect(Object.keys(s.historyTurn ?? {}).sort()).toEqual([...s.history].sort());
    for (const id of s.history) expect(s.historyTurn![id]).toBe(0);
  });

  it("records the turn each later item first joined the history on, once", () => {
    const start = endless();
    const id = start.history[0];
    let s: GameState = { ...start, historyTurn: { ...start.historyTurn, [id]: 99 } };
    const seen = new Set(s.history);
    for (let k = 0; k < 20 && !s.over; k++) {
      s = play(s, 1);
      for (const x of s.history.filter((h) => !seen.has(h))) {
        expect(s.historyTurn![x]).toBe(s.moves);
        seen.add(x);
      }
    }
    expect(seen.size).toBeGreaterThan(start.history.length);
    expect(s.historyTurn![id]).toBe(99);
  });

  it("loads states saved without it and plays identically with it stripped", () => {
    const old = strip(endless()) as GameState;
    expect(upgradeState(old)).toBe(old);
    const a = play(endless(), 30);
    const b = play(old, 30);
    expect(a.moves).toBeGreaterThan(5);
    expect(strip(a)).toEqual(strip(b));
    for (const id of old.history) expect(b.historyTurn?.[id]).toBeUndefined();
  });
});
