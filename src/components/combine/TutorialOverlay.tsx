"use client";

import React, { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { GameState } from "@/combine/engine";
import {
  LESSONS,
  WEB_LESSONS,
  currentStep,
  resolveTip,
  type TourZone,
  type TutorialPos,
} from "@/combine/tutorial";

/**
 * Tutorial coach card (T-0400): the current lesson and step, a glow around
 * the step's target zone, and a button for info steps. The card docks in a
 * fixed-height slot under the top bar (T-0405), so it stays in one place for
 * every step and never sits on a target; it stacks above sheets. Tiles and cells for the step are
 * outlined by the board itself (`highlight` props).
 *
 * No scrim: the board stays fully interactive. The rails live in
 * CombineBoard's `act`; when they reject an action, `nudge` ticks and the
 * card shakes to pull the eye back to the instruction.
 */
export function TutorialOverlay({
  pos,
  state,
  nudge,
  paused = false,
  onNext,
  onJump,
  onBack,
  completed,
  onExit,
  dock = null,
}: {
  pos: TutorialPos | null;
  /** Layout slot the coach card renders into (T-0405). Without one it
   *  floats at the top of the screen. */
  dock?: HTMLElement | null;
  state: GameState;
  /** Bumped every time the rails reject an action. */
  nudge: number;
  /** True while a blocking modal is open. */
  paused?: boolean;
  onNext: () => void;
  /** Start lesson `i` from the top (also used to replay the current one). */
  onJump: (i: number) => void;
  /** Go back to an earlier step of this lesson (T-0447). The board lands
   *  on the nearest step that works from a fresh board (see backTarget). */
  onBack: (step: number) => void;
  /** Lessons the player has finished, for ticks in the lesson list. */
  completed: ReadonlySet<number>;
  onExit: () => void;
}) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [listOpen, setListOpen] = useState(false);
  // Close the lesson list whenever the lesson or step moves on.
  useEffect(() => {
    setListOpen(false);
  }, [pos?.lesson, pos?.step]);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const step = pos ? currentStep(pos) : null;
  const spot: TourZone | null = step?.spot ?? null;

  useLayoutEffect(() => {
    if (!spot || paused || !pos) {
      setRect(null);
      return;
    }
    // Some zones exist twice (the Recipes column on wide screens, the
    // Recipes button on phones); use whichever one is showing.
    const target = [
      ...document.querySelectorAll<HTMLElement>(`[data-tour="${spot}"]`),
    ].find((el) => el.getClientRects().length > 0);
    if (!target) {
      setRect(null);
      return;
    }
    // Skip the glow while something (a sheet) covers the target: it would
    // draw on top of the sheet, pointing at nothing the player can tap.
    const measure = () => {
      const r = target.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      setRect(hit && !target.contains(hit) ? null : r);
    };
    measure();
    // Sheets and cards slide in; measure again once they've settled.
    const settle = [150, 350].map((ms) => window.setTimeout(measure, ms));
    // Sheets portal into <body>; re-check coverage as they open and close
    // (and again once their slide-in has finished).
    let late = 0;
    const mo = new MutationObserver(() => {
      measure();
      window.clearTimeout(late);
      late = window.setTimeout(measure, 260);
    });
    mo.observe(document.body, { childList: true });
    const ro = new ResizeObserver(measure);
    ro.observe(target);
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      settle.forEach((t) => window.clearTimeout(t));
      ro.disconnect();
      mo.disconnect();
      window.clearTimeout(late);
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [spot, pos, paused]);

  if (!mounted || paused || !pos || !step) return null;

  const lesson = LESSONS[pos.lesson];
  const atBottom =
    !dock && (spot === "score" || spot === "more");
  // Ring sits 4px outside the target, clamped so it (and its 7px ripple)
  // always stays on screen, even around controls flush to an edge.
  const pad = 4;
  const edge = 2;
  const box = rect && {
    left: Math.max(edge, rect.left - pad),
    top: Math.max(edge, rect.top - pad),
    right: Math.min(window.innerWidth - edge, rect.right + pad),
    bottom: Math.min(window.innerHeight - edge, rect.bottom + pad),
  };

  const coach = (
    <div
      key={nudge}
      className={`cbtut-coach${atBottom ? " bottom" : ""}${nudge > 0 ? " nudge" : ""}`}
      role="dialog"
      aria-label={`Tutorial: ${lesson.title}`}
    >
      <div className="cbtut-coach-head">
        <span className="cbtut-coach-lesson">
          {pos.lesson + 1}/{WEB_LESSONS.length} · {lesson.title}
        </span>
        <span className="cbtut-coach-nav">
          <button
            type="button"
            className="cbtut-coach-back"
            onClick={() => onBack(pos.step - 1)}
            disabled={pos.step === 0}
            aria-label="Previous step"
            title="Previous step"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M10 3.5 5.5 8l4.5 4.5" />
            </svg>
          </button>
          <span className="cbtut-coach-dots">
            {lesson.steps.map((_, i) =>
              i < pos.step ? (
                <button
                  key={i}
                  type="button"
                  className="done"
                  onClick={() => onBack(i)}
                  aria-label={`Back to step ${i + 1} of ${lesson.steps.length}`}
                  title={`Step ${i + 1}`}
                />
              ) : (
                <i
                  key={i}
                  className={i === pos.step ? "on" : undefined}
                  aria-label={i === pos.step ? `Step ${i + 1} of ${lesson.steps.length}` : undefined}
                />
              ),
            )}
          </span>
        </span>
        <button
          type="button"
          className={`cbtut-coach-lessons${listOpen ? " on" : ""}`}
          aria-expanded={listOpen}
          aria-label="Choose a lesson"
          onClick={() => setListOpen((o) => !o)}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h0M2.5 8h0M2.5 12h0" />
          </svg>
          Lessons
        </button>
        <button
          type="button"
          className="cbtut-overlay-close"
          onClick={onExit}
          aria-label="Exit tutorial"
        >
          ×
        </button>
      </div>
      {listOpen ? (
        <ol className="cbtut-coach-list" aria-label="Lessons">
          {WEB_LESSONS.map((l, i) => (
            <li key={l.id}>
              <button
                type="button"
                className={i === pos.lesson ? "on" : undefined}
                aria-current={i === pos.lesson ? "step" : undefined}
                onClick={() => onJump(i)}
              >
                <span className="n">{completed.has(i) ? "✓" : i + 1}</span>
                {l.title}
                {i === pos.lesson && <em>restart</em>}
              </button>
            </li>
          ))}
        </ol>
      ) : (
        // Buttons float into the bottom-right corner of a fixed-height text
        // box (the spacer pushes them down), so the tip wraps around them
        // and the card keeps one height for every step.
        <div className={`cbtut-coach-main${step.next ? " has-actions" : ""}`}>
          {step.next && <span className="cbtut-coach-spacer" aria-hidden="true" />}
          {step.next && (
            <div className="cbtut-coach-actions">
              {pos.step === lesson.steps.length - 1 && (
                <button
                  type="button"
                  className="cbh cbtut-replay"
                  onClick={() => onJump(pos.lesson)}
                  aria-label="Replay lesson"
                  title="Replay lesson"
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M3 8a5 5 0 1 0 1.6-3.7M3 2.5v2.8h2.8" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                className="cbh cbh-primary"
                onClick={onNext}
              >
                {/* The web's last lesson ends the tutorial; its label is the app's "Next lesson" (T-0807). */}
                {pos.lesson === WEB_LESSONS.length - 1 && pos.step === lesson.steps.length - 1 ? "Start playing" : step.next}
              </button>
            </div>
          )}
          <p className="cbtut-overlay-body">{resolveTip(step, state)}</p>
        </div>
      )}
    </div>
  );

  return (
    <>
      {createPortal(
        <div
          className="cbtut-overlay"
          aria-live="polite"
          style={{ pointerEvents: "none" }}
        >
          {box && (
            <div
              className="cbtut-overlay-spotlight"
              style={{
                position: "fixed",
                left: box.left,
                top: box.top,
                width: box.right - box.left,
                height: box.bottom - box.top,
                pointerEvents: "none",
              }}
            />
          )}
          {step.demo && <GestureHand key={`${pos.lesson}:${pos.step}`} />}
          {!dock && coach}
        </div>,
        document.body,
      )}
      {dock && createPortal(coach, dock)}
    </>
  );
}

/* ---------- gesture hand (T-0413) ---------- */

/** Fingertip position inside the 40px hand graphic. */
const TIP = { x: 19, y: 7 };

/**
 * A ghost hand that drags the step's tray tile onto the board, every few
 * seconds, so the gesture is shown rather than described. It aims at the
 * outlined tray tile and the first outlined cell (or the middle of the
 * board when any cell will do), and bows out for the rest of the step as
 * soon as the player touches anything.
 */
function GestureHand() {
  const ref = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    const hand = ref.current;
    if (!hand || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let stopped = false;
    let anim: Animation | null = null;
    let ghost: HTMLElement | null = null;
    const dropGhost = () => {
      ghost?.remove();
      ghost = null;
    };
    const centre = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2 - TIP.x, y: r.top + r.height / 2 - TIP.y };
    };
    const play = () => {
      if (stopped || document.querySelector(".cbtray .cbp.sel")) return;
      const from = document.querySelector(".cbtray .cbp.hl");
      const to =
        document.querySelector(".cbboard .cbc.hl") ??
        document.querySelector('.cbboard [data-cb="14"]');
      if (!from || !to) return;
      const a = centre(from);
      const b = centre(to);
      const at = (p: { x: number; y: number }, s: number) => `translate(${p.x}px, ${p.y}px) scale(${s})`;
      anim?.cancel();
      dropGhost();
      // A faded copy of the tile rides under the finger, so it reads as a
      // drag rather than a tap.
      const fr = from.getBoundingClientRect();
      const tr = to.getBoundingClientRect();
      const g = from.cloneNode(true) as HTMLElement;
      g.removeAttribute("id");
      g.classList.add("cbtut-ghost");
      g.setAttribute("aria-hidden", "true");
      Object.assign(g.style, { width: `${fr.width}px`, height: `${fr.height}px` });
      hand.before(g);
      ghost = g;
      const s = Math.min(1, tr.width / fr.width);
      const gAt = (r: DOMRect, k: number) =>
        `translate(${r.left + r.width / 2 - fr.width / 2}px, ${r.top + r.height / 2 - fr.height / 2}px) scale(${k})`;
      g.animate(
        [
          { offset: 0, transform: gAt(fr, 1), opacity: 0 },
          { offset: 0.22, transform: gAt(fr, 1), opacity: 0 },
          { offset: 0.3, transform: gAt(fr, 1), opacity: 0.6 },
          { offset: 0.62, transform: gAt(tr, s), opacity: 0.6, easing: "ease-out" },
          { offset: 0.86, transform: gAt(tr, s), opacity: 0.6 },
          { offset: 1, transform: gAt(tr, s), opacity: 0 },
        ],
        { duration: 2200, easing: "ease-in-out", fill: "both" },
      );
      anim = hand.animate(
        [
          { offset: 0, transform: at(a, 1), opacity: 0 },
          { offset: 0.12, transform: at(a, 1), opacity: 1 },
          { offset: 0.22, transform: at(a, 0.85), opacity: 1 },
          { offset: 0.62, transform: at(b, 0.85), opacity: 1, easing: "ease-out" },
          { offset: 0.72, transform: at(b, 1), opacity: 1 },
          { offset: 0.86, transform: at(b, 1), opacity: 1 },
          { offset: 1, transform: at(b, 1), opacity: 0 },
        ],
        { duration: 2200, easing: "ease-in-out", fill: "both" },
      );
    };
    const stop = () => {
      stopped = true;
      anim?.cancel();
      dropGhost();
      hand.style.opacity = "0";
    };
    const first = window.setTimeout(play, 700);
    const loop = window.setInterval(play, 3400);
    document.addEventListener("pointerdown", stop, true);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(loop);
      document.removeEventListener("pointerdown", stop, true);
      anim?.cancel();
      dropGhost();
    };
  }, []);
  return (
    <div ref={ref} className="cbtut-hand" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="44" height="44">
        <path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V10h.5V8.5a1.5 1.5 0 0 1 3 0V10h.5v-.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.8-2.4L4.6 14.4a1.5 1.5 0 0 1 2.3-1.9L9 14.5z" />
      </svg>
    </div>
  );
}
