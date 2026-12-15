/**
 * Guided tutorial for Combine (T-0400): a series of short lessons, each
 * revealing one mechanic on a preset board.
 *
 * Each lesson is a real run on the real reducer, but on the tutorial's own
 * fixed recipe bundle (`tutorial-bundle.ts`), so it never depends on the
 * knowledge base. Lessons are on rails: every step says which actions it
 * accepts (`allow`), and the board rejects everything else with a nudge,
 * so the player can't wander off the script or soft-lock a lesson.
 *
 * A step finishes in one of three ways:
 *  - `done(state)`: a state test, checked after every accepted action;
 *  - `signal`: a UI event the board reports (helpers menu opened, Move
 *    mode armed, history opened, Pull's pick opened, a recipe chip tapped);
 *  - `next`: an info step the player reads and dismisses with a button.
 *
 * The run is purely local: it never persists to a save slot, never talks
 * to the server and never writes to the collection. Finishing or exiting
 * flips the per-user `hasSeenCombineTutorial` flag (anon players use a
 * localStorage key).
 */

import { newGame, type Action, type GameState } from "./engine";
import { edgeNeighbours } from "./match";
import { START_LIVES } from "./missions";
import { tutId, tutorialBundle } from "./tutorial-bundle";
import type { ThemeKey } from "@made-of/core/combine/types";

/** Elements a step can spotlight, matched against `[data-tour=<zone>]`. */
export type TourZone =
  | "tray"
  | "board"
  /** The hold tray under the board (T-0596). */
  | "hold"
  /** The History button under the board (T-0596; was the history strip, "shelf"). */
  | "history"
  | "score"
  | "helpers"
  | "recipes"
  | "discovery"
  | "more"
  | "book"
  /** The mission strip (endless) / chapter bar. */
  | "chapter"
  /** The More sheet's Look row (app only, T-0807). */
  | "look";

/** UI events the board reports to the tutorial. */
export type TutorialSignal =
  | "helpers-open"
  | "move-mode"
  | "shore-mode"
  | "history-open"
  /** History opened in pick mode from the Pull helper (T-0596). */
  | "pull-open"
  | "recipe-chip"
  | "more-open"
  /** The discovery card (recipe preview) was closed. */
  | "discovery-closed"
  | "book-open"
  /** An item's detail card opened; carries the item id. */
  | "card-open"
  /** The Look sheet opened / closed (app only, T-0807). */
  | "look-open"
  | "look-closed";

export interface StepHighlight {
  board?: number[];
  tray?: number[];
  hold?: number[];
  /** Item ids to mark in the history sheet (the rest are locked). */
  history?: string[];
}

export interface LessonStep {
  tip: string | ((s: GameState) => string);
  spot?: TourZone;
  /** Tiles / cells to outline for this step. */
  hl?: (s: GameState) => StepHighlight;
  /** Reducer actions the step accepts. Omitted = none. `choose` /
   *  `cancel-choice` are always allowed while a picker is open. */
  allow?: (a: Action, s: GameState) => boolean;
  done?: (s: GameState) => boolean;
  signal?: TutorialSignal;
  /** With `signal`: only this item (slug) counts. */
  item?: string;
  /** The helper this step wants: marked in the Helpers menu, rest locked. */
  menu?: "hint" | "swap" | "clear" | "move" | "shore" | "pluck" | "pull" | "wipe" | "undo";
  /** Info step: dismissed with a button carrying this label. */
  next?: string;
  /** Show the gesture hand dragging the outlined tray tile to the board. */
  demo?: boolean;
}

export interface LessonSetup {
  /** cell index → item slug. */
  board: Record<number, string>;
  /** The opening tray (three slugs; "" for an empty slot). */
  tray: [string, string, string];
  /** Later trays, three slugs at a time. */
  script?: string[];
  /** cell index → turns left before that tile crumbles. */
  crumbling?: Record<number, number>;
  /** Helper charges; every helper not listed is zero. */
  helpers?: {
    mv?: number;
    shore?: number;
    pulls?: number;
    hints?: number;
    swaps?: number;
    clears?: number;
    pluck?: number;
    undos?: number;
  };
  /** Slugs already in the history. */
  history?: string[];
  /** Slugs already found this run (so the collection has something in it). */
  found?: string[];
  /** Open "make" missions (T-0464): target slug and turn limit. Turns
   *  on the mission strip, which shows next to the coach card. */
  missions?: { target: string; turns: number }[];
  /** Missions already done towards the next level. */
  levelProgress?: number;
  /** Lives left (with `missions`). */
  lives?: number;
}

export interface Lesson {
  id: string;
  title: string;
  /** Only the app plays it (it shows app-only features). App-only lessons come last, so the
   *  web's lesson numbers never shift; the web plays WEB_LESSONS (T-0807). */
  appOnly?: true;
  setup: LessonSetup;
  steps: LessonStep[];
}

/* ---------- helpers for writing rails ---------- */

const T = tutId;
const N = 6;

/** The tile a place / drop-on action would put down, if any. */
function tileOf(a: Action, s: GameState): string | null {
  if (a.type !== "place" && a.type !== "drop-on" && a.type !== "hold") return null;
  const src = a.type === "hold" ? "tray" : a.source ?? "tray";
  return (src === "hold" ? s.hold[a.slot] : s.tray[a.slot]) ?? null;
}

function cellOf(s: GameState, slug: string): number {
  return s.board.indexOf(T(slug));
}

/** Empty cells edge-adjacent to every copy of `slug` on the board. */
function emptyAround(s: GameState, ...slugs: string[]): number[] {
  const out = new Set<number>();
  for (const slug of slugs) {
    s.board.forEach((v, at) => {
      if (v !== T(slug)) return;
      for (const c of edgeNeighbours(at, N)) if (s.board[c] == null) out.add(c);
    });
  }
  return [...out];
}

function traySlot(s: GameState, slug: string): number[] {
  const i = s.tray.indexOf(T(slug));
  return i < 0 ? [] : [i];
}

function holdSlot(s: GameState, slug: string): number[] {
  const i = s.hold.indexOf(T(slug));
  return i < 0 ? [] : [i];
}

/** Accept placing `slug` (from `source`) on one of `cells(s)`. */
function placeOnly(
  slug: string,
  cells: (s: GameState) => number[] | "any",
  source: "tray" | "hold" = "tray",
) {
  return (a: Action, s: GameState) => {
    if (a.type !== "place") return false;
    if ((a.source ?? "tray") !== source) return false;
    if (tileOf(a, s) !== T(slug)) return false;
    const ok = cells(s);
    return ok === "any" ? s.board[a.cell] == null : ok.includes(a.cell);
  };
}

const found = (slug: string) => (s: GameState) => s.found.includes(T(slug));

/* ---------- the lessons ---------- */

export const LESSONS: readonly Lesson[] = [
  {
    id: "first",
    title: "Your first combine",
    setup: { board: {}, tray: ["egg", "flour", "apple"] },
    steps: [
      {
        tip: "Drag the egg from your tray onto the board, or tap the egg and then tap a square.",
        hl: (s) => ({ tray: traySlot(s, "egg") }),
        demo: true,
        allow: placeOnly("egg", () => "any"),
        done: (s) => cellOf(s, "egg") >= 0,
      },
      {
        tip: "Now put the flour right next to it. Tiles that go together combine when they touch.",
        demo: true,
        hl: (s) => ({ tray: traySlot(s, "flour"), board: emptyAround(s, "egg") }),
        allow: placeOnly("flour", (s) => emptyAround(s, "egg")),
        done: found("pasta"),
      },
      {
        tip: "Something new! This card shows the recipe you just found. Tap it to close.",
        spot: "discovery",
        signal: "discovery-closed",
      },
      {
        tip: "Egg and flour made pasta. Every combine scores points.",
        spot: "score",
        next: "Next",
      },
      {
        tip: "Finished tiles leave the board, but History keeps everything you make or use.",
        spot: "history",
        next: "Next lesson",
      },
    ],
  },
  {
    id: "chains",
    title: "Chains",
    // Lemonade in the top-right corner; cake as a snake in the bottom-left
    // (egg-sugar-flour, a gap, milk-oven). Egg and flour never touch, so
    // pasta can't fire; butter in the gap joins the halves.
    setup: {
      board: { 4: "lemon", 11: "water", 18: "egg", 19: "sugar", 25: "flour", 32: "milk", 33: "oven" },
      tray: ["sugar", "butter", "apple"],
    },
    steps: [
      {
        tip: "Lemonade takes three tiles: lemon, sugar and water. Put the sugar where it touches both.",
        hl: (s) => ({ tray: traySlot(s, "sugar"), board: [5, 10] }),
        allow: placeOnly("sugar", () => [5, 10]),
        done: found("lemonade"),
      },
      {
        tip: "Recipe tiles must all connect, but a chain counts: sugar links the lemon and water.",
        next: "Next",
      },
      {
        tip: "Cake takes six things, in two halves down there. Put the butter in the gap to join them.",
        hl: (s) => ({ tray: traySlot(s, "butter"), board: [31] }),
        allow: placeOnly("butter", () => [31]),
        done: found("cake"),
      },
      {
        tip: "Big recipes are worth more. Look for chains you can join, not just pairs.",
        next: "Next lesson",
      },
    ],
  },
  {
    id: "spotting",
    title: "Glowing squares",
    // Pasta is already known, so picking up the flour lights the squares
    // around both eggs (the board's own drop preview, not a tutorial
    // outline: no board `hl`, so nothing else is dimmed).
    setup: {
      board: { 14: "egg", 27: "egg" },
      tray: ["flour", "apple", "tomato"],
      found: ["pasta"],
    },
    steps: [
      {
        tip: "Now the board helps. Pick up the flour: squares that light up make pasta. Drop it there.",
        hl: (s) => ({ tray: traySlot(s, "flour") }),
        allow: placeOnly("flour", (s) => emptyAround(s, "egg")),
        done: (s) => s.board.filter((x) => x === T("egg")).length < 2,
      },
      {
        tip: "Squares only light up for things you've made before. New recipes are yours to find.",
        next: "Next lesson",
      },
    ],
  },
  {
    id: "missions",
    title: "Missions",
    // T-0464: endless runs on missions, levels and lives, not chapters.
    // Two missions are already done this level, so making the chocolate
    // finishes the third and the level-up (toast, helper top-up, fresh
    // tray, a life back) is the real one. Chocolate is a recipe the
    // tutorial uses nowhere else, so it reads as new (T-0447).
    setup: {
      board: { 14: "cocoa" },
      tray: ["sugar", "apple", "tomato"],
      script: ["apple", "tomato", "apple"],
      found: ["pasta", "lemonade", "latte", "cheese", "butter", "cream", "lemon", "water", "milk"],
      missions: [
        { target: "chocolate", turns: 4 },
        { target: "cake", turns: 30 },
        { target: "cheese", turns: 20 },
      ],
      levelProgress: 2,
      lives: 2,
    },
    steps: [
      {
        tip: "Endless gives you three missions at a time, up here. Each number is the turns left.",
        spot: "chapter",
        next: "Next",
      },
      {
        tip: "Chocolate only has 4 turns left. Put the sugar next to the cocoa to make it.",
        spot: "chapter",
        hl: (s) => ({ tray: traySlot(s, "sugar"), board: emptyAround(s, "cocoa") }),
        allow: placeOnly("sugar", (s) => emptyAround(s, "cocoa")),
        done: (s) => s.chapter >= 1,
      },
      {
        tip: "Mission done: points and a new mission. That was your third this level: Level 2!",
        spot: "chapter",
        next: "Next",
      },
      {
        tip: "Levels grow your hold and give a life back. A mission that runs out of turns costs one.",
        spot: "chapter",
        next: "Next lesson",
      },
    ],
  },
  {
    id: "collection",
    title: "Your collection",
    setup: { board: {}, tray: ["apple", "tomato", ""], found: ["pasta", "lemonade"] },
    steps: [
      {
        tip: "Every new thing you make is saved to your collection. Open the menu up here.",
        spot: "more",
        signal: "more-open",
      },
      {
        tip: "Tap Collection.",
        spot: "book",
        signal: "book-open",
      },
      {
        tip: "Here's your pasta and lemonade. Endless games in any theme all add to this collection.",
        next: "Next",
      },
      {
        tip: "Your account saves your collection. Without one, it's gone when you leave: sign in.",
        next: "Next",
      },
      {
        tip: "The daily has its own collection, so everyone starts even.",
        next: "Next lesson",
      },
    ],
  },
  {
    id: "promote",
    title: "Promote",
    setup: { board: { 14: "milk" }, tray: ["apple", "tomato", ""] },
    steps: [
      {
        tip: (s) =>
          s.choosing
            ? "Milk can become more than one thing. Pick one to find out what."
            : "See the arrow on the milk? Some tiles turn into something new by themselves. Tap it.",
        hl: (s) => (s.choosing ? {} : { board: [14] }),
        allow: (a) => a.type === "promote" && a.cell === 14,
        done: (s) => s.found.includes(T("butter")) || s.found.includes(T("cream")),
      },
      {
        tip: "Watch for that arrow: one tap turns a tile into something new, and counts as a find.",
        next: "Next lesson",
      },
    ],
  },
  {
    id: "move",
    title: "Helpers",
    setup: {
      board: { 8: "coffee", 27: "milk" },
      tray: ["apple", "tomato", ""],
      helpers: { mv: 1 },
    },
    steps: [
      {
        tip: "Coffee and milk make a latte, but they're too far apart. Open Helpers.",
        spot: "helpers",
        signal: "helpers-open",
      },
      {
        tip: "Choose Move.",
        spot: "helpers",
        signal: "move-mode",
        menu: "move",
      },
      {
        tip: "Now drag the milk next to the coffee.",
        hl: (s) => ({ board: [cellOf(s, "milk"), ...emptyAround(s, "coffee")].filter((c) => c >= 0) }),
        allow: (a, s) =>
          a.type === "move" && a.from === cellOf(s, "milk") && emptyAround(s, "coffee").includes(a.to),
        done: found("latte"),
      },
      {
        tip: "Helpers are limited. You earn more as you make new discoveries.",
        next: "Next lesson",
      },
    ],
  },
  {
    id: "crumble",
    title: "Crumbling",
    setup: {
      board: { 14: "lemon", 16: "apple" },
      tray: ["tomato", "apple", ""],
      crumbling: { 14: 2, 16: 1 },
      helpers: { shore: 1 },
    },
    steps: [
      {
        tip: "Tiles left unused crumble away. A countdown appears in a tile's last 3 turns.",
        spot: "board",
        hl: () => ({ board: [14, 16] }),
        next: "Next",
      },
      {
        tip: "Save the lemon. Open Helpers and choose Shore.",
        spot: "helpers",
        signal: "shore-mode",
        menu: "shore",
      },
      {
        tip: "Tap the lemon to shore it up.",
        hl: () => ({ board: [14] }),
        allow: (a) => a.type === "shore" && a.cell === 14,
        done: (s) => s.shored[14] === true,
      },
      {
        tip: "Now place the tomato anywhere and watch what happens.",
        hl: (s) => ({ tray: traySlot(s, "tomato") }),
        allow: placeOnly("tomato", () => "any"),
        done: (s) => s.board[16] == null,
      },
      {
        tip: "The apple crumbled. The shored lemon stays safe for as long as it stays put.",
        next: "Next lesson",
      },
    ],
  },
  {
    id: "hold",
    title: "Recipes and the hold",
    setup: {
      board: { 14: "milk", 23: "water" },
      tray: ["salt", "sugar", "lemon"],
      script: ["apple", "tomato", ""],
    },
    steps: [
      {
        tip: "Recipes shows what your tiles can make. Open it and tap a ? to see what it needs.",
        spot: "recipes",
        signal: "recipe-chip",
      },
      {
        tip: "Put the salt next to the milk.",
        hl: (s) => ({ tray: traySlot(s, "salt"), board: emptyAround(s, "milk") }),
        allow: placeOnly("salt", (s) => emptyAround(s, "milk")),
        done: found("cheese"),
      },
      {
        tip: "No need for the sugar yet. Drag it into your hold, the row above your tiles, for later.",
        spot: "hold",
        hl: (s) => ({ tray: traySlot(s, "sugar") }),
        allow: (a, s) => a.type === "hold" && tileOf(a, s) === T("sugar"),
        done: (s) => s.hold.includes(T("sugar")),
      },
      {
        tip: "Put the lemon next to the water.",
        hl: (s) => ({ tray: traySlot(s, "lemon"), board: emptyAround(s, "water") }),
        allow: placeOnly("lemon", (s) => emptyAround(s, "water")),
        done: (s) => cellOf(s, "lemon") >= 0,
      },
      {
        tip: "Now finish the lemonade with the sugar from your hold.",
        hl: (s) => ({ hold: holdSlot(s, "sugar"), board: emptyAround(s, "lemon", "water") }),
        allow: placeOnly("sugar", (s) => emptyAround(s, "lemon", "water"), "hold"),
        done: found("lemonade"),
      },
      {
        tip: "Held tiles wait safely until you need them, and the hold grows as you progress.",
        next: "Next lesson",
      },
    ],
  },
  {
    id: "history",
    title: "Your history",
    setup: {
      board: { 14: "egg" },
      tray: ["apple", "tomato", ""],
      helpers: { pulls: 1 },
      history: ["flour", "lemon", "sugar", "water", "milk", "coffee", "salt"],
    },
    steps: [
      {
        tip: "No flour in sight? History keeps everything you've had this run. Tap it to look.",
        spot: "history",
        signal: "history-open",
      },
      {
        // T-0596: History is for looking; pulling is a helper.
        tip: "There's the flour. History is just for looking: to bring a copy back, open Helpers.",
        spot: "helpers",
        hl: () => ({ history: [T("flour")] }),
        signal: "helpers-open",
      },
      {
        tip: "Choose Pull. It opens your history so you can pick what to bring back.",
        spot: "helpers",
        menu: "pull",
        signal: "pull-open",
      },
      {
        tip: "Tap the flour to pull a copy into your hold.",
        menu: "pull",
        hl: () => ({ history: [T("flour")] }),
        allow: (a) => a.type === "pull" && a.item === T("flour"),
        done: (s) => s.hold.includes(T("flour")),
      },
      {
        tip: "Now place the flour next to the egg.",
        hl: (s) => ({ hold: holdSlot(s, "flour"), board: emptyAround(s, "egg") }),
        allow: placeOnly("flour", (s) => emptyAround(s, "egg"), "hold"),
        done: found("pasta"),
      },
      {
        tip: "Pulls are limited and each one takes a turn, so save them for the tile you really need.",
        next: "Next lesson",
      },
    ],
  },
  {
    id: "helpers",
    title: "More helpers",
    // Board: an egg to hint at, an apple to clear, a lemon to stash. The
    // tray is all dead ends, so Swap has a reason; the script deals the
    // swapped tray (flour goes with the egg, for Hint).
    setup: {
      board: { 14: "egg", 21: "apple", 9: "lemon" },
      tray: ["tomato", "apple", "tomato"],
      script: ["flour", "sugar", "tomato"],
      helpers: { undos: 1, swaps: 1, hints: 1, clears: 1, pluck: 1 },
    },
    steps: [
      {
        tip: "Place the tomato anywhere.",
        hl: (s) => ({ tray: [s.tray.indexOf(T("tomato"))] }),
        allow: (a, s) => a.type === "place" && (a.source ?? "tray") === "tray" && s.tray[a.slot] === T("tomato") && s.board[a.cell] == null,
        done: (s) => cellOf(s, "tomato") >= 0,
      },
      {
        tip: "Changed your mind? Open Helpers and tap Undo to take your last tile back.",
        spot: "helpers",
        menu: "undo",
        allow: (a) => a.type === "undo",
        done: (s) => s.undos === 0,
      },
      {
        tip: "Nothing in your tray fits? Open Helpers and tap Swap for three new tiles.",
        spot: "helpers",
        menu: "swap",
        allow: (a) => a.type === "swap",
        done: (s) => s.swaps === 0,
      },
      {
        tip: "Not sure what to make? Open Helpers and tap Hint.",
        spot: "helpers",
        menu: "hint",
        allow: (a) => a.type === "hint",
        done: (s) => s.hints === 0,
      },
      {
        tip: "Try it: put the flour next to the egg.",
        hl: (s) => ({ tray: traySlot(s, "flour"), board: emptyAround(s, "egg") }),
        allow: placeOnly("flour", (s) => emptyAround(s, "egg")),
        done: found("pasta"),
      },
      {
        tip: "Clear removes one tile from the board. Open Helpers, choose Clear, then tap the apple.",
        spot: "helpers",
        menu: "clear",
        hl: (s) => ({ board: [cellOf(s, "apple")] }),
        allow: (a, s) => a.type === "clear" && a.cell === cellOf(s, "apple"),
        done: (s) => cellOf(s, "apple") < 0,
      },
      {
        tip: "Stash lifts a tile into your hold without a turn. Choose Stash, then tap the lemon.",
        spot: "helpers",
        menu: "pluck",
        hl: (s) => ({ board: [cellOf(s, "lemon")] }),
        allow: (a, s) => a.type === "pluck-hold" && a.cell === cellOf(s, "lemon"),
        done: (s) => s.hold.includes(T("lemon")),
      },
      {
        tip: "Last, Wipe: clears the board and hold but costs all your helpers. Unlocks at level 3.",
        // The web ends here and shows "Start playing" (WEB_LESSONS); the app goes on to "Make it yours".
        next: "Next lesson",
      },
    ],
  },
  {
    // T-0807: show players the Look, Sound and Haptics settings are there. App only: the
    // web's frozen game has no Look sheet.
    id: "looks",
    title: "Make it yours",
    appOnly: true,
    setup: { board: { 13: "egg", 14: "lemon", 20: "milk", 21: "apple" }, tray: ["apple", "tomato", "flour"] },
    steps: [
      {
        tip: "Combine can look and sound the way you like. Open the menu up here.",
        spot: "more",
        signal: "more-open",
      },
      {
        tip: "Tap Look to change how your tiles are drawn.",
        spot: "look",
        signal: "look-open",
      },
      {
        tip: "Pick any look: your board changes straight away. Close this when you're happy.",
        signal: "look-closed",
      },
      {
        tip: "The same menu has Sound, with music and effect packs, and Haptics, a buzz on each move.",
        next: "Start playing",
      },
    ],
  },
];

/** The lessons the web plays: every lesson but the app-only ones at the end (T-0807). */
export const WEB_LESSONS: readonly Lesson[] = LESSONS.filter((l) => !l.appOnly);

/* ---------- running a lesson ---------- */

export interface TutorialPos {
  lesson: number;
  step: number;
}

/** Fresh state for lesson `i`, on the tutorial bundle. */
export function lessonState(i: number, theme: ThemeKey): GameState {
  const lesson = LESSONS[i];
  const bundle = tutorialBundle();
  const { setup } = lesson;
  const script = [...setup.tray, ...(setup.script ?? [])].map((x) => (x ? T(x) : ""));
  const s = newGame(theme, bundle, { mode: "tutorial", size: N, seed: 1, scripted: script }).state;
  for (const [cell, slug] of Object.entries(setup.board)) s.board[Number(cell)] = T(slug);
  for (const [cell, left] of Object.entries(setup.crumbling ?? {})) {
    const c = Number(cell);
    // `n` is only used before the warning window; once `warn` is set the
    // countdown is locked, so any n works.
    s.crumb[c] = { id: s.board[c]!, n: 0, warn: left };
  }
  s.mv = setup.helpers?.mv ?? 0;
  s.shore = setup.helpers?.shore ?? 0;
  s.pulls = setup.helpers?.pulls ?? 0;
  s.swaps = setup.helpers?.swaps ?? 0;
  s.clears = setup.helpers?.clears ?? 0;
  s.hints = setup.helpers?.hints ?? 0;
  s.pluck = setup.helpers?.pluck ?? 0;
  s.undos = setup.helpers?.undos ?? 0;
  const history = new Set<string>();
  for (const x of setup.history ?? []) history.add(T(x));
  for (const x of [...s.board, ...s.tray]) if (x) history.add(x);
  s.found = (setup.found ?? []).map(T);
  for (const x of s.found) history.add(x);
  s.history = [...history];
  if (setup.missions) {
    s.missions = setup.missions.map((m, i) => ({
      id: i + 1,
      kind: "make" as const,
      target: T(m.target),
      need: 1,
      have: 0,
      reward: 100,
      helper: null,
      dealtAt: 0,
      turns: m.turns,
    }));
    s.nextMissionId = setup.missions.length + 1;
    s.levelProgress = setup.levelProgress ?? 0;
    s.lives = setup.lives ?? START_LIVES;
  }
  return s;
}

export function currentStep(pos: TutorialPos): LessonStep | null {
  return LESSONS[pos.lesson]?.steps[pos.step] ?? null;
}

export function resolveTip(step: LessonStep, s: GameState): string {
  return typeof step.tip === "function" ? step.tip(s) : step.tip;
}

/** Does the current step accept this action? */
export function tutorialAllows(pos: TutorialPos, a: Action, s: GameState): boolean {
  if (s.choosing && (a.type === "choose" || a.type === "cancel-choice")) return true;
  const step = currentStep(pos);
  return !!step?.allow?.(a, s);
}

/** Where "back to step `wanted`" lands in a lesson (T-0447). Going back
 *  restores the board as it was when that step began, but closes every
 *  menu and mode, so it moves further back while:
 *   - the target waits for the discovery card to close (with the card
 *     already gone, it would skip itself straight away), or
 *   - the step before it opened something the target relies on (Helpers,
 *     a mode, a sheet); the player redoes that step instead. */
export function backTarget(lesson: number, wanted: number): number {
  const steps = LESSONS[lesson]?.steps ?? [];
  let k = Math.max(0, Math.min(wanted, steps.length - 1));
  while (k > 0) {
    const sig = steps[k].signal;
    const prevSig = steps[k - 1].signal;
    if (sig === "discovery-closed" || (prevSig && prevSig !== "discovery-closed")) k--;
    else break;
  }
  return k;
}

/** Step index after `s`: moves past every `done` step whose test passes.
 *  Signal and info steps only move on their own triggers. */
export function advanceStep(pos: TutorialPos, s: GameState): TutorialPos {
  const steps = LESSONS[pos.lesson]?.steps ?? [];
  let step = pos.step;
  while (step < steps.length && steps[step].done?.(s)) step++;
  return step === pos.step ? pos : { lesson: pos.lesson, step };
}

/** Position after the board reports `signal`. */
export function signalStep(
  pos: TutorialPos,
  signal: TutorialSignal,
  item?: string | null,
): TutorialPos {
  const step = currentStep(pos);
  if (!step || step.signal !== signal) return pos;
  if (step.item && item !== T(step.item)) return pos;
  return { lesson: pos.lesson, step: pos.step + 1 };
}

/** localStorage key for anon users' "seen tutorial" flag. Signed-in users
 *  use `authUser.hasSeenCombineTutorial` on the server. */
export const TUTORIAL_SEEN_KEY = "madeof:cbtut";

export function hasSeenTutorialLocal(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(TUTORIAL_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function markTutorialSeenLocal(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
  } catch {
    // ignore
  }
}
