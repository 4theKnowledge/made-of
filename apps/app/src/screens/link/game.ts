/**
 * The Link daily's local state and the pure helpers around it, mirroring
 * the web's src/components/link/types.ts, LinkBoard.tsx and share-card.ts.
 */
import type { MoveDelta } from './api';

export interface PathStep {
  code: string;
  name: string;
}

export interface GameState {
  /** Steps along the route; path[0] is the start. Undo pops it. */
  path: PathStep[];
  /** One per move made, in order. Undo keeps them: an undone move still
   *  counts (T-0471). */
  deltas: MoveDelta[];
  /** Moves made, undone ones included. What the daily is scored on. */
  moveCount: number;
  /** Every item ever hinted at, so the count survives moves. */
  hintCodes: string[];
  /** Only the latest hint glows. */
  lastHintCode: string | null;
  gaveUp: boolean;
  done: boolean;
}

export const newGame = (start: PathStep): GameState => ({
  path: [start],
  deltas: [],
  moveCount: 0,
  hintCodes: [],
  lastHintCode: null,
  gaveUp: false,
  done: false,
});

/** Same key as the web's linkDailyStorageKey, on this device's storage. */
export const gameKey = (day: string) => `madeof:daily:${day}`;

/** A free play pair's game: the web's key. */
export const freeGameKey = (start: string, goal: string) => `madeof:link:free:${start}:${goal}`;

/** The free play pair in progress (start, goal, par), so leaving Link and
 *  coming back lands on the same board. Empty when picking a new pair. */
export const FREE_PUZZLE_KEY = 'madeof:link:free:current';

export type LinkMode = 'daily' | 'free';

/** What the feedback line says when the server has no hint from where you are (T-0555). */
export const NO_HINT = 'No hint from here.';

export const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The player's local day (local-midnight dailies, T-0470). */
export function localDayKey(now: Date = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${m}-${d}`;
}

export function msUntilLocalMidnight(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return Math.max(0, next.getTime() - now.getTime());
}

/** "3h 05m", "4m 09s", "12s": the web's NextDailyCountdown format. */
export function formatCountdown(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

/** The web's formatDuration (src/lib/duration.ts). */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

/** What to tell the player when a request fails (the web's failMsg). */
export function failMsg(status: number): string {
  if (status === 429) return 'That was a lot of moves at once. Wait a few seconds and try again.';
  if (status === 0) return 'Couldn’t reach Made Of. Check your connection and try again.';
  return 'Something went wrong. Try again.';
}

/** The result sheet's headline (LinkResultSheet). */
export function verdict(moves: number, par: number, hints: number): string {
  const over = moves - par;
  if (over <= 0) return hints > 0 ? 'Par, with a little help.' : 'Perfect. You matched par.';
  return over <= 2 ? 'Nicely done.' : 'You got there.';
}

/** Screen-reader summary of the move squares. */
export function squaresLabel(deltas: MoveDelta[]): string {
  const n = (d: MoveDelta) => deltas.filter((x) => x === d).length;
  return `${n('closer')} closer, ${n('same')} level, ${n('further')} further away`;
}

/* ---------- Share (packages/core/src/link/share-card.ts) ---------- */

export interface ShareCard {
  /** Daily day key; empty for free play. */
  day: string;
  /** Daily number; 0 for free play. */
  number: number;
  start: string;
  goal: string;
  moves: number;
  par: number;
  hints: number;
  squares: MoveDelta[];
}

const SHARE_ORIGIN = 'https://madeof.app';
const SQ_CODE: Record<MoveDelta, string> = { closer: 'g', same: 'y', further: 'r' };

export const shareTitle = (c: ShareCard) => (c.day ? `Daily Link #${c.number || '?'}` : 'Link · Free play');

export function shareUrl(c: ShareCard): string {
  const q = new URLSearchParams();
  if (c.day) q.set('d', c.day);
  if (c.number) q.set('n', String(c.number));
  q.set('a', c.start);
  q.set('b', c.goal);
  q.set('m', String(c.moves));
  q.set('p', String(c.par));
  if (c.hints) q.set('h', String(c.hints));
  if (c.squares.length) q.set('q', c.squares.slice(0, 60).map((d) => SQ_CODE[d]).join(''));
  return `${SHARE_ORIGIN}/link/s?${q.toString()}`;
}

/** Text for the share sheet, without the link. */
export function shareText(c: ShareCard): string {
  return [
    `Made Of · ${shareTitle(c)}`,
    `${cap(c.start)} → ${c.goal}`,
    `${plural(c.moves, 'move')} · par ${c.par}${c.hints ? ` · ${plural(c.hints, 'hint')}` : ''}`,
    c.squares.map((d) => (d === 'closer' ? '🟩' : d === 'same' ? '🟨' : '🟥')).join(''),
  ]
    .filter(Boolean)
    .join('\n');
}
