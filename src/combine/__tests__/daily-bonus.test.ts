import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import { newGame, reduce, type GameState } from "../engine";
import type { CombineRecipe } from "@made-of/core/combine/types";
import { dailyResultFields } from "../progress-writer";

const snapshot = buildSnapshot(toRows(loadKnowledgeBase()));
const bundle = buildThemeBundle(snapshot, "everything", 0, "daily", null);

/** Fire `r` by putting its first ingredient on the board and placing the
 *  second next to it (debug-deal into the tray). Returns the new state
 *  and the events. */
function make(state: GameState, r: CombineRecipe) {
  let s: GameState = { ...state, board: state.board.slice(), debug: true };
  s.board.fill(null);
  s.board[0] = r.all[0];
  s = reduce(s, bundle, { type: "debug-deal", slot: 0, tile: r.all[1] }).state;
  let res = reduce(s, bundle, { type: "place", slot: 0, cell: 1 });
  const events = [...res.events];
  if (res.state.choosing) {
    const idx = res.state.choosing.options.findIndex((o) => o.out === r.out);
    res = reduce(res.state, bundle, { type: "choose", outputIndex: Math.max(0, idx) });
    events.push(...res.events);
  }
  return { state: { ...res.state, debug: false }, events };
}

/** Two-ingredient recipes from base tiles that `make` reliably fires. */
const usable: CombineRecipe[] = (() => {
  const base = new Set(bundle.base);
  const out: CombineRecipe[] = [];
  const seen = new Set<string>();
  for (const r of bundle.recipes) {
    if (r.all.length !== 2 || !r.all.every((x) => base.has(x)) || seen.has(r.out)) continue;
    const probe = newGame("everything", bundle, { daily: "2026-01-01", size: 6 }).state;
    if (make(probe, r).state.found.includes(r.out)) {
      out.push(r);
      seen.add(r.out);
    }
    if (out.length >= 2) break;
  }
  return out;
})();

function start(manifest: string[], bonus: string[] | null) {
  return newGame("everything", bundle, {
    mode: "daily",
    daily: "2026-01-01",
    size: 6,
    manifest,
    bonus,
  }).state;
}

describe("daily bonus items (T-0383)", () => {
  it("has two fireable recipes to test with", () => {
    expect(usable.length).toBe(2);
  });

  it("a bonus find is recorded, scores nothing extra (T-0385) and doesn't end the run", () => {
    const [core, extra] = usable;
    const s0 = start([core.out], [extra.out]);
    const { state, events } = make(s0, extra);
    expect(state.bonusFound).toEqual([extra.out]);
    expect(events.some((e) => e.type === "bonus-found" && e.out === extra.out)).toBe(true);
    // Same score as making the same recipe with no bonus row.
    const plain = make(start([core.out], null), extra).state;
    expect(state.score).toBe(plain.score);
    expect(state.over).toBe(false);
    expect(state.coreTurns).toBeNull();
  });

  it("completing the core with bonus left keeps the run going and records coreTurns", () => {
    const [core, extra] = usable;
    const { state, events } = make(start([core.out], [extra.out]), core);
    expect(state.manifestFound).toEqual([core.out]);
    expect(state.over).toBe(false);
    expect(state.coreTurns).toBe(state.moves);
    expect(events.some((e) => e.type === "core-complete")).toBe(true);
    // The player can bank the run whenever they like.
    expect(reduce(state, bundle, { type: "finish" }).state.over).toBe(true);
  });

  it("the run ends once core and bonus are both complete", () => {
    const [core, extra] = usable;
    const a = make(start([core.out], [extra.out]), core).state;
    const b = make(a, extra);
    expect(b.state.over).toBe(true);
    expect(b.state.coreTurns).toBe(a.coreTurns);
    expect(b.events.some((e) => e.type === "core-complete")).toBe(false);
  });

  it("without a bonus row the core still ends the run immediately", () => {
    const [core] = usable;
    const { state } = make(start([core.out], null), core);
    expect(state.over).toBe(true);
  });

  it("drops bonus ids that are on the core, and bonus without a core", () => {
    const [core, extra] = usable;
    expect(start([core.out], [core.out, extra.out]).bonus).toEqual([extra.out]);
    expect(start([], [extra.out]).bonus).toBeNull();
  });

  it("dailyResultFields ranks speed on coreTurns, not total moves", () => {
    const [core, extra] = usable;
    const done = make(start([core.out], [extra.out]), core).state;
    const later = { ...done, moves: done.moves + 25 };
    const r = dailyResultFields(later);
    expect(r.turns).toBe(done.coreTurns);
    expect(r.totalTurns).toBe(done.moves + 25);
    expect(r.bonusSize).toBe(1);
    expect(r.bonusFound).toBe(0);
  });
});
