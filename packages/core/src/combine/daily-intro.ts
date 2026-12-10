/**
 * The Combine daily's intro (T-0582): the words the web's start sheet and
 * the app's start card both show before the player commits, so the two
 * read the same. Counts only: nothing here names or hints at the day's
 * core or bonus items (they stay on the board, after Start).
 */

import { dailyDateLabel, dailyNumber } from "./daily-number";
import type { DailyShareSummary } from "./share";

/** One finished daily, as GET /api/combine/daily/status's `record` sends it. */
export interface DailyIntroResult {
  turns: number;
  coreFound: number;
  coreSize: number;
  bonusFound: number;
  bonusSize: number;
  score: number;
  made: number;
  durationMs: number | null;
}

/** The status route's `record`: null signed out. */
export interface DailyIntroRecord {
  streak: { current: number; best: number };
  today: DailyIntroResult | null;
  yesterday: DailyIntroResult | null;
}

/** "Daily Combine #46 · Fri 11 Dec". */
export function dailyIntroKicker(day: string): string {
  return `Daily Combine #${dailyNumber(day)} · ${dailyDateLabel(day)}`;
}

/** The goal in one line. */
export function dailyIntroGoal(coreSize: number): string {
  if (coreSize <= 0) return "Ready?";
  return `Find the ${coreSize} core item${coreSize === 1 ? "" : "s"}`;
}

/** How it's scored, in one line. */
export const DAILY_INTRO_SCORING =
  "You're ranked on the turns it takes to find every core item. Bonus items only break ties after turns.";

/** Headline once today's daily is done. */
export const DAILY_INTRO_PLAYED = "You've played today's daily";

const complete = (r: DailyIntroResult) => r.coreSize > 0 && r.coreFound >= r.coreSize;

/** A finished day in a few words: "8 / 8 found in 21 turns." */
export function dailyResultLine(r: DailyIntroResult): string {
  return `${r.coreFound} / ${r.coreSize} found in ${r.turns} turn${r.turns === 1 ? "" : "s"}.`;
}

/** A stat cell: a big value and its label. */
export interface IntroCell {
  big: string;
  label: string;
}

/** The intro's stat cells before Start, signed in: streak, best, yesterday. */
export function dailyIntroCells(record: DailyIntroRecord): IntroCell[] {
  const y = record.yesterday;
  const yesterday: IntroCell = !y
    ? { big: "—", label: "yesterday" }
    : complete(y)
      ? { big: String(y.turns), label: `turn${y.turns === 1 ? "" : "s"} yesterday` }
      : { big: `${y.coreFound}/${y.coreSize}`, label: "found yesterday" };
  return [
    { big: String(record.streak.current), label: "day streak" },
    { big: String(record.streak.best), label: "best streak" },
    yesterday,
  ];
}

/** The cells once today is done: turns, core found, bonus found. */
export function dailyPlayedCells(r: DailyIntroResult): IntroCell[] {
  return [
    { big: String(r.turns), label: r.turns === 1 ? "turn" : "turns" },
    { big: `${r.coreFound}/${r.coreSize}`, label: "core found" },
    { big: r.bonusSize ? `${r.bonusFound}/${r.bonusSize}` : "—", label: "bonus" },
  ];
}

/** A share summary for a day finished on another device (no local state). */
export function recordShareSummary(day: string, r: DailyIntroResult): DailyShareSummary {
  return {
    key: day,
    score: r.score,
    made: r.made,
    best: null,
    coreFound: r.coreFound,
    coreSize: r.coreSize,
    bonusFound: r.bonusFound,
    bonusSize: r.bonusSize,
    turns: r.turns,
  };
}
