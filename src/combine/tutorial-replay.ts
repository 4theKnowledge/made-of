/**
 * The guided tutorial for a thin client (T-0557).
 *
 * The web runs the tutorial (tutorial.ts) on its own reducer in the
 * browser. A thin client has no reducer (D14), so it sends the lesson
 * number and everything the player has done in it so far (`log`), and
 * this replays that log from the lesson's preset board on the same
 * reducer, rails and step rules the web uses. Same lessons, copy, boards
 * and scripted trays; nothing is stored, nothing touches a run, the
 * collection or the leaderboard, and the tutorial bundle is the fixed
 * closed world from tutorial-bundle.ts (no knowledge-base content).
 *
 * A log entry is one of:
 *  - `{ action }`: a reducer action, checked against the step's rails;
 *  - `{ signal, item? }`: a UI event the board reports (Helpers opened,
 *    a mode armed, a sheet opened, the discovery card closed...);
 *  - `{ next: true }`: the info step's button.
 *
 * Every entry but the last must be one the rails accept (the client only
 * keeps accepted ones). The last one may be refused: the answer then says
 * `rejected`, describes the position before it, and the client nudges.
 */

import { reduce, type Action, type Event, type GameState } from "./engine";
import { findHint, type HintResult } from "./hint";
import {
  LESSONS,
  advanceStep,
  backTarget,
  currentStep,
  lessonState,
  resolveTip,
  signalStep,
  tutorialAllows,
  type TourZone,
  type TutorialPos,
  type TutorialSignal,
} from "./tutorial";
import { tutId, tutorialBundle } from "./tutorial-bundle";

export const TUTORIAL_LOG_MAX = 80;

export type TutorialEntry =
  | { action: Action }
  | { signal: TutorialSignal; item?: string | null }
  | { next: true };

const SIGNALS: ReadonlySet<string> = new Set<TutorialSignal>([
  "helpers-open",
  "move-mode",
  "shore-mode",
  "history-open",
  "pull-open",
  "recipe-chip",
  "more-open",
  "discovery-closed",
  "book-open",
  "card-open",
  "look-open",
  "look-closed",
]);

/** Shape check for one entry (actions are checked by the caller's
 *  validateActionShape, passed in so this module stays DB-free). */
export function isTutorialEntry(v: unknown, isAction: (a: unknown) => boolean): v is TutorialEntry {
  if (!v || typeof v !== "object") return false;
  const e = v as Record<string, unknown>;
  const keys = Object.keys(e);
  if ("action" in e) return keys.length === 1 && isAction(e.action);
  if ("signal" in e) {
    return (
      typeof e.signal === "string" &&
      SIGNALS.has(e.signal) &&
      (e.item === undefined || e.item === null || typeof e.item === "string") &&
      keys.every((k) => k === "signal" || k === "item")
    );
  }
  return keys.length === 1 && e.next === true;
}

export interface TutorialStepView {
  lesson: number;
  title: string;
  /** Every lesson's title, for the coach card's lesson list. */
  lessons: string[];
  step: number;
  steps: number;
  tip: string;
  spot: TourZone | null;
  hl: { board: number[]; tray: number[]; hold: number[]; history: string[] };
  /** The helper this step wants: the rest of the Helpers menu is locked. */
  menu: string | null;
  /** Info step: the button's label. */
  next: string | null;
  signal: TutorialSignal | null;
  /** With `signal`: only this item id counts. */
  item: string | null;
  /** Show the gesture hand dragging the outlined tray tile to the board. */
  demo: boolean;
  /** Where "back to step i" lands, per step (tutorial.ts backTarget). */
  back: number[];
}

export interface TutorialReplay {
  state: GameState;
  /** The state before the last accepted entry (the diff's base). */
  prev: GameState;
  pos: TutorialPos;
  /** Entries accepted (the client's next log length). */
  accepted: number;
  rejected: boolean;
  /** The last entry was a `next` on the lesson's final step. */
  complete: boolean;
  /** Events of the last entry, when it was an accepted action. */
  events: Event[];
  hint: HintResult | null;
}

export class TutorialLogError extends Error {}

/** Replay `log` on lesson `lesson`. Throws TutorialLogError for a log the
 *  rails could never have produced (an earlier entry refused). */
export function replayTutorial(lesson: number, log: readonly TutorialEntry[]): TutorialReplay {
  if (!Number.isInteger(lesson) || lesson < 0 || lesson >= LESSONS.length) throw new TutorialLogError("no such lesson");
  if (log.length > TUTORIAL_LOG_MAX) throw new TutorialLogError("log too long");
  const bundle = tutorialBundle();
  let state = lessonState(lesson, "everything");
  let prev = state;
  let pos: TutorialPos = { lesson, step: 0 };
  let events: Event[] = [];
  let hint: HintResult | null = null;
  let complete = false;
  const refuse = (k: number): TutorialReplay | never => {
    if (k !== log.length - 1) throw new TutorialLogError(`entry ${k} refused`);
    return { state, prev: state, pos, accepted: k, rejected: true, complete: false, events: [], hint: null };
  };
  for (let k = 0; k < log.length; k++) {
    const e = log[k];
    if (complete) throw new TutorialLogError("lesson already complete");
    events = [];
    hint = null;
    if ("action" in e) {
      const a = e.action;
      if (!tutorialAllows(pos, a, state)) return refuse(k);
      if (a.type === "hint") {
        hint = findHint(bundle, {
          board: state.board,
          size: state.n,
          tray: state.tray,
          hold: state.hold,
          chapter: state.chapter,
          found: new Set(state.found),
        });
      }
      const r = reduce(state, bundle, a);
      if (r.state === state || (r.events.length > 0 && r.events.every((x) => x.type === "nope"))) return refuse(k);
      prev = state;
      state = r.state;
      events = r.events;
      pos = advanceStep(pos, state);
    } else if ("signal" in e) {
      const next = signalStep(pos, e.signal, e.item ?? null);
      if (next === pos) return refuse(k);
      prev = state;
      pos = advanceStep(next, state);
    } else {
      const step = currentStep(pos);
      if (!step?.next) return refuse(k);
      prev = state;
      if (pos.step + 1 < LESSONS[lesson].steps.length) pos = advanceStep({ lesson, step: pos.step + 1 }, state);
      else complete = true;
    }
  }
  return { state, prev, pos, accepted: log.length, rejected: false, complete, events, hint };
}

/** What the coach card shows for `pos` on `state`. */
export function tutorialStepView(pos: TutorialPos, state: GameState): TutorialStepView {
  const lesson = LESSONS[pos.lesson];
  const step = lesson.steps[Math.min(pos.step, lesson.steps.length - 1)];
  const hl = step.hl?.(state) ?? {};
  return {
    lesson: pos.lesson,
    title: lesson.title,
    lessons: LESSONS.map((l) => l.title),
    step: pos.step,
    steps: lesson.steps.length,
    tip: resolveTip(step, state),
    spot: step.spot ?? null,
    hl: { board: hl.board ?? [], tray: hl.tray ?? [], hold: hl.hold ?? [], history: hl.history ?? [] },
    menu: step.menu ?? null,
    next: step.next ?? null,
    signal: step.signal ?? null,
    item: step.item ? tutId(step.item) : null,
    demo: !!step.demo,
    back: lesson.steps.map((_, i) => backTarget(pos.lesson, i)),
  };
}
