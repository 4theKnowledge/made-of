import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import { dealTray, type DealerView } from "../deal";
import { reduce, type Action, type GameState } from "../engine";
import { makeRng } from "../rng";
import {
  LESSONS,
  WEB_LESSONS,
  advanceStep,
  backTarget,
  currentStep,
  lessonState,
  resolveTip,
  signalStep,
  tutorialAllows,
  type TutorialPos,
  type TutorialSignal,
} from "../tutorial";
import { TUTORIAL_ITEMS, TUTORIAL_RECIPES, tutId, tutorialBundle } from "../tutorial-bundle";

const bundle = tutorialBundle();
const T = tutId;

function scriptedView(script: string[]): DealerView {
  return {
    bundle,
    board: Array(36).fill(null),
    tray: [null, null, null],
    size: 6,
    rng: makeRng(1),
    found: [],
    scripted: script,
  };
}

describe("scripted dealer", () => {
  it("consumes scripted tiles from the front of the queue in order", () => {
    const view = scriptedView([T("egg"), T("flour"), T("apple"), T("milk")]);
    expect(dealTray(view)).toEqual([T("egg"), T("flour"), T("apple")]);
    expect(view.scripted).toEqual([T("milk")]);
  });

  it("deals an empty slot for an empty string", () => {
    expect(dealTray(scriptedView([T("egg"), "", ""]))).toEqual([T("egg"), null, null]);
  });

  it("falls back to normal picks once the script runs out", () => {
    const tray = dealTray(scriptedView([T("egg")]));
    expect(tray[0]).toBe(T("egg"));
    expect(tray[1]).not.toBeNull();
    expect(tray[2]).not.toBeNull();
  });
});

describe("tutorial bundle", () => {
  it("is a closed world: only the tutorial recipes exist", () => {
    expect(bundle.recipes).toHaveLength(TUTORIAL_RECIPES.length);
    for (const r of bundle.recipes) {
      for (const id of [r.out, ...r.all]) expect(bundle.items.has(id)).toBe(true);
    }
  });

  // Drift check: the tutorial never depends on the KB at runtime, but it
  // must not teach a recipe the real game doesn't have. If this fails, the
  // KB changed: update TUTORIAL_RECIPES (and the lessons) to match.
  it("every tutorial recipe still exists in the knowledge base", () => {
    const snap = buildSnapshot(toRows(loadKnowledgeBase()));
    const live = buildThemeBundle(snap, "everything");
    const slug = (id: string) => live.items.get(id)?.slug ?? id;
    const liveKeys = new Set(
      live.recipes.map((r) => `${slug(r.out)}=${r.all.map(slug).sort().join("+")}`),
    );
    for (const [out, ...ins] of TUTORIAL_RECIPES) {
      expect(liveKeys, `${out} = ${ins.join(" + ")}`).toContain(`${out}=${[...ins].sort().join("+")}`);
    }
    const liveSlugs = new Set([...live.items.values()].map((i) => i.slug));
    for (const it of TUTORIAL_ITEMS) expect(liveSlugs, it.slug).toContain(it.slug);
  });
});

/* ---------- lessons, played on rails ---------- */

type Move = Action | { signal: TutorialSignal; item?: string } | { next: true };

/** Play a lesson the way the board does: every action must pass the
 *  rails, then the step advances. Returns the final position + state. */
function play(lesson: number, moves: Move[]) {
  let s: GameState = lessonState(lesson, "everything");
  let pos: TutorialPos = { lesson, step: 0 };
  for (const m of moves) {
    if ("signal" in m) {
      const next = signalStep(pos, m.signal, m.item);
      expect(next, `signal ${m.signal} at step ${pos.step}`).not.toBe(pos);
      pos = next;
    } else if ("next" in m) {
      expect(currentStep(pos)?.next, `step ${pos.step} is an info step`).toBeTruthy();
      pos = advanceStep({ lesson, step: pos.step + 1 }, s);
    } else {
      expect(tutorialAllows(pos, m, s), `${JSON.stringify(m)} allowed at step ${pos.step}`).toBe(true);
      s = reduce(s, bundle, m).state;
      pos = advanceStep(pos, s);
    }
  }
  return { pos, s };
}

function finishes(lesson: number, moves: Move[]) {
  const { pos, s } = play(lesson, moves);
  expect(pos.step).toBe(LESSONS[lesson].steps.length);
  expect(s.over).toBe(false);
  return s;
}

const idx = (id: string) => LESSONS.findIndex((l) => l.id === id);

describe("lessons", () => {
  it("every step has copy and exactly one way to finish", () => {
    for (const l of LESSONS) {
      const s = lessonState(LESSONS.indexOf(l), "everything");
      for (const step of l.steps) {
        expect(resolveTip(step, s).length).toBeGreaterThan(0);
        const ways = [step.done, step.signal, step.next].filter(Boolean).length;
        expect(ways).toBe(1);
      }
      expect(l.steps[l.steps.length - 1].next).toBeTruthy();
    }
  });

  it("starts each lesson from its preset board, tray and helpers", () => {
    const s = lessonState(idx("crumble"), "everything");
    expect(s.board[14]).toBe(T("lemon"));
    expect(s.crumb[16]).toMatchObject({ id: T("apple"), warn: 1 });
    expect(s.tray).toEqual([T("tomato"), T("apple"), null]);
    expect(s.shore).toBe(1);
    expect(s.mv + s.swaps + s.clears + s.hints + s.pluck + s.pulls + s.undos).toBe(0);
  });

  it("first dish: egg + flour → pasta", () => {
    const s = finishes(idx("first"), [
      { type: "place", slot: 0, cell: 14 },
      { type: "place", slot: 1, cell: 15 },
      { signal: "discovery-closed" },
      { next: true },
      { next: true },
    ]);
    expect(s.found).toEqual([T("pasta")]);
  });

  it("first dish: rails reject the filler and a non-adjacent flour", () => {
    const s = lessonState(idx("first"), "everything");
    const pos = { lesson: idx("first"), step: 0 };
    expect(tutorialAllows(pos, { type: "place", slot: 2, cell: 14 }, s)).toBe(false);
    expect(tutorialAllows(pos, { type: "swap" }, s)).toBe(false);
    const placed = reduce(s, bundle, { type: "place", slot: 0, cell: 14 }).state;
    const at = advanceStep(pos, placed);
    expect(at.step).toBe(1);
    expect(tutorialAllows(at, { type: "place", slot: 1, cell: 30 }, placed)).toBe(false);
    expect(tutorialAllows(at, { type: "drop-on", slot: 1, cell: 14 }, placed)).toBe(false);
  });

  it("chains: sugar in the bend → lemonade, then butter joins the cake snake", () => {
    for (const cell of [5, 10]) {
      const s = finishes(idx("chains"), [
        { type: "place", slot: 0, cell },
        { next: true },
        { type: "place", slot: 1, cell: 31 },
        { next: true },
      ]);
      expect(s.found).toEqual([T("lemonade"), T("cake")]);
      // All six cake tiles left the board together.
      for (const c of [18, 19, 25, 31, 32, 33]) expect(s.board[c]).toBeNull();
    }
  });

  it("chains: the snake's halves never match on their own", () => {
    const s = lessonState(idx("chains"), "everything");
    // No pasta from the egg and flour already on the board.
    const placed = reduce(s, bundle, { type: "place", slot: 0, cell: 5 }).state;
    expect(placed.found).toEqual([T("lemonade")]);
    expect(placed.board[18]).toBe(T("egg"));
    expect(placed.board[25]).toBe(T("flour"));
  });

  it("collection: open More → Collection, with this run's finds in it", () => {
    const start = lessonState(idx("collection"), "everything");
    expect(start.found).toEqual([T("pasta"), T("lemonade")]);
    const s = finishes(idx("collection"), [
      { signal: "more-open" },
      { signal: "book-open" },
      { next: true },
      { next: true },
      { next: true },
    ]);
    expect(s.found).toEqual([T("pasta"), T("lemonade")]);
  });

  it("back: lands on a step that works with every menu closed", () => {
    const crumble = idx("crumble");
    // Step 2 (tap the lemon) needs Shore mode from step 1: back goes to 1.
    expect(backTarget(crumble, 2)).toBe(1);
    expect(backTarget(crumble, 1)).toBe(1);
    expect(backTarget(crumble, 0)).toBe(0);
    for (let l = 0; l < LESSONS.length; l++) {
      const steps = LESSONS[l].steps;
      for (let k = 0; k < steps.length; k++) {
        const t = backTarget(l, k);
        expect(t).toBeLessThanOrEqual(k);
        if (t > 0) {
          expect(steps[t].signal).not.toBe("discovery-closed");
          const prev = steps[t - 1].signal;
          expect(!prev || prev === "discovery-closed").toBe(true);
        }
      }
    }
  });

  it("missions: making the chocolate finishes the level's third mission", () => {
    expect(idx("missions")).toBe(idx("spotting") + 1);
    const s = finishes(idx("missions"), [
      { next: true },
      { type: "place", slot: 0, cell: 15 },
      { next: true },
      { next: true },
    ]);
    expect(s.chapter).toBe(1);
    expect(s.missionsDone).toBe(1);
    expect(s.levelProgress).toBe(0);
    expect(s.lives).toBe(3);
    expect(s.found).toContain(T("chocolate"));
    expect(s.missions!.some((m) => m.target === T("chocolate"))).toBe(false);
    expect(s.over).toBe(false);
  });

  it("glowing squares: right after chains; flour by either egg makes pasta", () => {
    expect(idx("spotting")).toBe(idx("chains") + 1);
    for (const cell of [15, 33]) {
      const s = finishes(idx("spotting"), [{ type: "place", slot: 0, cell }, { next: true }]);
      expect(s.found).toEqual([T("pasta")]);
    }
  });

  it("collection: comes right after missions", () => {
    expect(idx("collection")).toBe(idx("missions") + 1);
  });

  it("promote: milk → pick butter or cream", () => {
    const s = finishes(idx("promote"), [
      { type: "promote", cell: 14 },
      { type: "choose", outputIndex: 0 },
      { next: true },
    ]);
    expect(s.found.length).toBe(1);
    expect([T("butter"), T("cream")]).toContain(s.found[0]);
  });

  it("move: slide milk next to coffee → latte", () => {
    const s = finishes(idx("move"), [
      { signal: "helpers-open" },
      { signal: "move-mode" },
      { type: "move", from: 27, to: 9 },
      { next: true },
    ]);
    expect(s.found).toEqual([T("latte")]);
  });

  it("crumble: shored lemon survives, apple crumbles", () => {
    const s = finishes(idx("crumble"), [
      { next: true },
      { signal: "shore-mode" },
      { type: "shore", cell: 14 },
      { type: "place", slot: 0, cell: 0 },
      { next: true },
    ]);
    expect(s.board[14]).toBe(T("lemon"));
    expect(s.board[16]).toBeNull();
  });

  it("hold: cheese, park sugar, finish lemonade from the hold", () => {
    const s = finishes(idx("hold"), [
      { signal: "recipe-chip" },
      { type: "place", slot: 0, cell: 15 },
      { type: "hold", slot: 1 },
      { type: "place", slot: 2, cell: 22 },
      { type: "place", slot: 0, cell: 21, source: "hold" },
      { next: true },
    ]);
    expect(s.found).toEqual([T("cheese"), T("lemonade")]);
  });

  it("make it yours: app only, last; More, Look, close it, then Sound and Haptics", () => {
    const L = idx("looks");
    expect(L).toBe(LESSONS.length - 1);
    expect(LESSONS[L].appOnly).toBe(true);
    finishes(L, [{ signal: "more-open" }, { signal: "look-open" }, { signal: "look-closed" }, { next: true }]);
    expect(LESSONS[L].steps.at(-1)?.next).toBe("Start playing");
  });

  it("web lessons: every lesson but the app-only ones, which all come last", () => {
    expect(WEB_LESSONS.every((l) => !l.appOnly)).toBe(true);
    expect(LESSONS.slice(0, WEB_LESSONS.length)).toEqual(WEB_LESSONS);
    expect(LESSONS.slice(WEB_LESSONS.length).every((l) => l.appOnly)).toBe(true);
  });

  it("more helpers: undo, swap, hint, clear, pluck, then wipe info", () => {
    const L = idx("helpers");
    // The web's last lesson; the app goes on to the app-only ones (T-0807).
    expect(L).toBe(WEB_LESSONS.length - 1);
    const s = finishes(L, [
      { type: "place", slot: 0, cell: 0 },
      { type: "undo" },
      { type: "swap" },
      { type: "hint" },
      { type: "place", slot: 0, cell: 15 },
      { type: "clear", cell: 21 },
      { type: "pluck-hold", cell: 9 },
      { next: true },
    ]);
    expect(s.board[0]).toBeNull();
    expect(s.found).toEqual([T("pasta")]);
    expect(s.board[21]).toBeNull();
    expect(s.hold).toContain(T("lemon"));
    expect(s.mv + s.swaps + s.clears + s.hints + s.pluck + s.undos).toBe(0);
  });

  it("more helpers: rails only accept the helper the step names", () => {
    const L = idx("helpers");
    const s0 = lessonState(L, "everything");
    const placed = reduce(s0, bundle, { type: "place", slot: 0, cell: 0 }).state;
    const at = advanceStep({ lesson: L, step: 0 }, placed);
    expect(at.step).toBe(1);
    expect(tutorialAllows(at, { type: "swap" }, placed)).toBe(false);
    expect(tutorialAllows(at, { type: "clear", cell: 21 }, placed)).toBe(false);
    expect(tutorialAllows(at, { type: "undo" }, placed)).toBe(true);
  });

  it("history: browsing History doesn't pass the Pull step (T-0596)", () => {
    const pos = { lesson: idx("history"), step: 2 };
    expect(signalStep(pos, "history-open")).toBe(pos);
    expect(signalStep(pos, "pull-open").step).toBe(3);
  });

  it("history: only the flour can be pulled", () => {
    const L = idx("history");
    const s0 = lessonState(L, "everything");
    const pos = { lesson: L, step: 3 };
    expect(tutorialAllows(pos, { type: "pull", item: T("milk") }, s0)).toBe(false);
    expect(tutorialAllows(pos, { type: "pull", item: T("flour") }, s0)).toBe(true);
  });

  it("history: open History, then Helpers → Pull, pick flour → pasta", () => {
    const s = finishes(idx("history"), [
      { signal: "history-open" },
      { signal: "helpers-open" },
      { signal: "pull-open" },
      { type: "pull", item: T("flour") },
      { type: "place", slot: 0, cell: 15, source: "hold" },
      { next: true },
    ]);
    expect(s.found).toEqual([T("pasta")]);
  });
});

describe("tutorial tips fit the coach card (T-0600)", () => {
  // The app's coach card shows a tip in two lines at most (88 characters fit
  // at 375pt); longer copy would shrink or cut off.
  const MAX = 88;
  it(`every tip is ${MAX} characters or fewer`, () => {
    const long: string[] = [];
    for (const lesson of LESSONS) {
      for (const step of lesson.steps) {
        const tips =
          typeof step.tip === "string"
            ? [step.tip]
            : [true, false].map((choosing) => (step.tip as (s: unknown) => string)({ choosing } as never));
        for (const t of tips) if (t.length > MAX) long.push(`${t.length}: ${t}`);
      }
    }
    expect(long).toEqual([]);
  });
});
