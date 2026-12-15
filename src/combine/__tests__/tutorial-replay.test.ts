import { describe, expect, it } from "vitest";
import type { Action, GameState } from "@/combine/engine";
import { LESSONS } from "@/combine/tutorial";
import {
  TutorialLogError,
  isTutorialEntry,
  replayTutorial,
  tutorialStepView,
  type TutorialEntry,
} from "@/combine/tutorial-replay";

/** Every action a step could take on `s`, in a fixed order. */
function candidates(s: GameState): Action[] {
  if (s.choosing) return [{ type: "choose", outputIndex: 0 }];
  const out: Action[] = [];
  const cells = s.board.map((_, i) => i);
  for (const source of ["tray", "hold"] as const) {
    (source === "tray" ? s.tray : s.hold).forEach((t, slot) => {
      if (!t) return;
      for (const cell of cells) out.push({ type: "place", slot, cell, source });
      if (source === "tray") out.push({ type: "hold", slot });
    });
  }
  for (const cell of cells) {
    out.push({ type: "promote", cell }, { type: "shore", cell }, { type: "clear", cell }, { type: "pluck-hold", cell });
    for (const to of cells) out.push({ type: "move", from: cell, to });
  }
  for (const item of s.history) out.push({ type: "pull", item });
  out.push({ type: "undo" }, { type: "swap" }, { type: "hint" });
  return out;
}

/** Play lesson `i` to the end the way a player on the rails would. */
function walk(i: number): TutorialEntry[] {
  const log: TutorialEntry[] = [];
  for (let guard = 0; guard < 40; guard++) {
    const r = replayTutorial(i, log);
    if (r.complete) return log;
    const v = tutorialStepView(r.pos, r.state);
    if (v.next) {
      log.push({ next: true });
      continue;
    }
    if (v.signal) {
      log.push({ signal: v.signal, item: v.item });
      continue;
    }
    const pick = candidates(r.state).find((a) => !replayTutorial(i, [...log, { action: a }]).rejected);
    if (!pick) throw new Error(`lesson ${i} step ${r.pos.step}: no action passes the rails`);
    log.push({ action: pick });
  }
  throw new Error(`lesson ${i} never completes`);
}

describe("tutorial replay (T-0557)", () => {
  it.each(LESSONS.map((l, i) => [i, l.id] as const))("lesson %i (%s) can be played to the end on the rails", (i) => {
    const log = walk(i);
    const r = replayTutorial(i, log);
    expect(r.complete).toBe(true);
    expect(r.state.mode).toBe("tutorial");
    expect(r.accepted).toBe(log.length);
  });

  it("refuses an action the step doesn't teach, but only as the last entry", () => {
    const first = replayTutorial(0, []);
    const v = tutorialStepView(first.pos, first.state);
    expect(v).toMatchObject({ lesson: 0, step: 0, demo: true, title: LESSONS[0].title });
    expect(v.tip).toMatch(/egg/);
    const egg = v.hl.tray[0];
    const other = [0, 1, 2].find((s) => s !== egg)!;
    const off: TutorialEntry = { action: { type: "place", slot: other, cell: 14 } };
    const r = replayTutorial(0, [off]);
    expect(r).toMatchObject({ rejected: true, accepted: 0, events: [] });
    expect(r.state).toBe(r.prev);
    expect(() => replayTutorial(0, [off, { action: { type: "place", slot: egg, cell: 14 } }])).toThrow(TutorialLogError);
    // A signal or next the step isn't waiting for is refused too.
    expect(replayTutorial(0, [{ signal: "more-open" }]).rejected).toBe(true);
    expect(replayTutorial(0, [{ next: true }]).rejected).toBe(true);
  });

  it("works out a hint before the charge is spent", () => {
    const i = LESSONS.findIndex((l) => l.id === "helpers");
    const log = walk(i);
    const at = log.findIndex((e) => "action" in e && e.action.type === "hint");
    expect(at).toBeGreaterThan(0);
    expect(replayTutorial(i, log.slice(0, at + 1)).hint).not.toBeNull();
  });

  it("says where back lands for every step", () => {
    const r = replayTutorial(0, []);
    const v = tutorialStepView(r.pos, r.state);
    expect(v.back).toHaveLength(LESSONS[0].steps.length);
    v.back.forEach((b, k) => expect(b).toBeLessThanOrEqual(k));
  });

  it("rejects bad lessons, long logs and malformed entries", () => {
    expect(() => replayTutorial(-1, [])).toThrow(TutorialLogError);
    expect(() => replayTutorial(LESSONS.length, [])).toThrow(TutorialLogError);
    expect(() => replayTutorial(0, Array.from({ length: 81 }, () => ({ next: true as const })))).toThrow(TutorialLogError);
    const ok = (a: unknown) => !!a && typeof a === "object";
    expect(isTutorialEntry({ action: { type: "undo" } }, ok)).toBe(true);
    expect(isTutorialEntry({ action: 1 }, ok)).toBe(false);
    expect(isTutorialEntry({ signal: "book-open" }, ok)).toBe(true);
    expect(isTutorialEntry({ signal: "card-open", item: "tut-flour" }, ok)).toBe(true);
    expect(isTutorialEntry({ signal: "launch" }, ok)).toBe(false);
    // Every signal a lesson waits for is accepted, so no lesson can be unfinishable (T-0807).
    for (const l of LESSONS) for (const st of l.steps) if (st.signal) expect(isTutorialEntry({ signal: st.signal }, ok), st.signal).toBe(true);
    expect(isTutorialEntry({ signal: "book-open", extra: 1 }, ok)).toBe(false);
    expect(isTutorialEntry({ next: true }, ok)).toBe(true);
    expect(isTutorialEntry({ next: false }, ok)).toBe(false);
    expect(isTutorialEntry(null, ok)).toBe(false);
  });
});
