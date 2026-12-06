"use client";

import React, { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { GameState } from "@/combine/engine";
import {
  LESSONS,
  currentStep,
  resolveTip,
  type TourZone,
  type TutorialPos,
} from "@/combine/tutorial";

/**
 * Tutorial coach card (T-0400): the current lesson and step, a glow around
 * the step's target zone, and a button for info steps. Pinned to the top of
 * the screen (or the bottom when the target is up top) so it never sits on
 * the cells the player has to use. Tiles and cells for the step are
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
  completed,
  onExit,
}: {
  pos: TutorialPos | null;
  state: GameState;
  /** Bumped every time the rails reject an action. */
  nudge: number;
  /** True while a blocking modal is open. */
  paused?: boolean;
  onNext: () => void;
  /** Start lesson `i` from the top (also used to replay the current one). */
  onJump: (i: number) => void;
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
    const measure = () => setRect(target.getBoundingClientRect());
    measure();
    // Sheets and cards slide in; measure again once they've settled.
    const settle = [150, 350].map((ms) => window.setTimeout(measure, ms));
    const ro = new ResizeObserver(measure);
    ro.observe(target);
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      settle.forEach((t) => window.clearTimeout(t));
      ro.disconnect();
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [spot, pos, paused]);

  if (!mounted || paused || !pos || !step) return null;

  const lesson = LESSONS[pos.lesson];
  const atBottom = spot === "score" || spot === "shelf" || spot === "more";
  const pad = 6;

  return createPortal(
    <div className="cbtut-overlay" aria-live="polite" style={{ pointerEvents: "none" }}>
      {rect && (
        <div
          className="cbtut-overlay-spotlight"
          style={{
            position: "fixed",
            left: rect.left - pad,
            top: rect.top - pad,
            width: rect.width + pad * 2,
            height: rect.height + pad * 2,
            pointerEvents: "none",
          }}
        />
      )}
      <div
        key={nudge}
        className={`cbtut-coach${atBottom ? " bottom" : ""}${nudge > 0 ? " nudge" : ""}`}
        role="dialog"
        aria-label={`Tutorial: ${lesson.title}`}
      >
        <div className="cbtut-coach-head">
          <span className="cbtut-coach-lesson">
            {pos.lesson + 1}/{LESSONS.length} · {lesson.title}
          </span>
          <span className="cbtut-coach-dots" aria-hidden="true">
            {lesson.steps.map((_, i) => (
              <i key={i} className={i < pos.step ? "done" : i === pos.step ? "on" : undefined} />
            ))}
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
            {LESSONS.map((l, i) => (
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
          <>
            <p className="cbtut-overlay-body">{resolveTip(step, state)}</p>
            {step.next && (
              <div className="cbtut-coach-actions">
                {pos.step === lesson.steps.length - 1 && (
                  <button type="button" className="cbh" onClick={() => onJump(pos.lesson)}>
                    Replay lesson
                  </button>
                )}
                <button type="button" className="cbh cbh-primary" onClick={onNext}>
                  {step.next}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
