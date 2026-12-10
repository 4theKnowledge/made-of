import { useSyncExternalStore } from 'react';

import { deviceStore } from '@/lib/device-store';

/**
 * "Now playing" (T-0552): the game in progress, shown as a slim bar at the
 * bottom of every screen except that game's own (`components/now-playing-bar.tsx`),
 * so the player can hop between Explore and a game. Games publish here; the bar
 * only reads. Saved on this device so it survives a restart. It's only a
 * reminder: each game keeps its own state (Link on the device, Combine on
 * the server), and clearing or minimising an entry never ends a game.
 *
 * One entry per game, and the bar shows the most recently updated one that
 * isn't expired. Per game rather than a single slot so that
 * finishing a Combine run brings back the Link you left half-done, instead
 * of forgetting it.
 *
 * Publishing, from a game screen or its hook:
 *
 *   setNowPlaying({ game: 'link', id, title: 'Link #45', detail: '3 moves · par 7',
 *                   href: { pathname: '/link', params: { mode: 'daily' } } });
 *   clearNowPlaying('link', id); // solved, given up or finished
 */

export type NowPlayingGame = 'link' | 'combine';

/** Where tapping the bar goes: an app route and its params (kept plain so it saves as JSON). */
export interface NowPlayingHref {
  pathname: string;
  params?: Record<string, string>;
}

export interface NowPlaying {
  game: NowPlayingGame;
  /** Which puzzle or run this is (a day, a pair, a run id). `clearNowPlaying` with an id only clears a match. */
  id?: string;
  /** Short name: "Link #45", "Link · Free play", "Combine · Everything". */
  title: string;
  /** One line of where you are: "Bread → wheat · 3 moves · par 7", "135 pts". */
  detail: string;
  href: NowPlayingHref;
  /** Epoch ms after which the entry is stale and hidden (a daily at local midnight). */
  expiresAt?: number;
  /** Epoch ms of the last change. */
  updatedAt: number;
  /** The player minimised the bar to a chip; it opens out again when the game changes. */
  minimised?: boolean;
}

/** Each game's screen. The bottom bar never draws on these (the other game shows in the header instead). */
export const GAME_ROUTES: Record<NowPlayingGame, string> = { link: '/link', combine: '/combine' };

/** Whether this pathname is a game's screen. */
export const isGameRoute = (pathname: string) => Object.values(GAME_ROUTES).includes(pathname);

/** What a game passes in: the rest is the store's. */
export type NowPlayingInput = Omit<NowPlaying, 'updatedAt' | 'minimised'>;

type Entries = Partial<Record<NowPlayingGame, NowPlaying>>;

const KEY = 'made-of.now-playing.v1';
const GAMES: readonly NowPlayingGame[] = ['link', 'combine'];
const EMPTY: Entries = {};

function valid(e: unknown): e is NowPlaying {
  const x = e as NowPlaying | null;
  return (
    !!x &&
    GAMES.includes(x.game) &&
    typeof x.title === 'string' &&
    typeof x.detail === 'string' &&
    typeof x.updatedAt === 'number' &&
    typeof x.href?.pathname === 'string'
  );
}

function read(): Entries {
  const raw = deviceStore.get(KEY);
  if (!raw) return EMPTY;
  try {
    const saved = JSON.parse(raw) as Record<string, unknown>;
    const out: Entries = {};
    for (const g of GAMES) if (valid(saved?.[g]) && (saved[g] as NowPlaying).game === g) out[g] = saved[g] as NowPlaying;
    return out;
  } catch {
    return EMPTY;
  }
}

let current: Entries | null = null;
const listeners = new Set<() => void>();

function entries(): Entries {
  current ??= read();
  return current;
}

function commit(next: Entries) {
  current = next;
  deviceStore.set(KEY, JSON.stringify(next));
  for (const l of listeners) l();
}

const sameHref = (a: NowPlayingHref, b: NowPlayingHref) =>
  a.pathname === b.pathname && JSON.stringify(a.params ?? {}) === JSON.stringify(b.params ?? {});

/**
 * Publish (or update) a game in progress. Call it on every change; a call
 * that changes nothing is a no-op, so a minimised bar stays a chip until
 * the game actually moves on (a move, a new day).
 */
export function setNowPlaying(input: NowPlayingInput): void {
  const prev = entries()[input.game];
  if (
    prev &&
    prev.id === input.id &&
    prev.title === input.title &&
    prev.detail === input.detail &&
    prev.expiresAt === input.expiresAt &&
    sameHref(prev.href, input.href)
  ) {
    return;
  }
  commit({ ...entries(), [input.game]: { ...input, updatedAt: Date.now() } });
}

/** The game ended (solved, given up, finished). With an `id`, only clears that puzzle or run. */
export function clearNowPlaying(game: NowPlayingGame, id?: string): void {
  const prev = entries()[game];
  if (!prev || (id !== undefined && prev.id !== id)) return;
  const next = { ...entries() };
  delete next[game];
  commit(next);
}

/** Collapse the bar to a chip (true) or open it out again (false). Never ends the game. */
export function minimiseNowPlaying(game: NowPlayingGame, minimised = true): void {
  const prev = entries()[game];
  if (!prev || !!prev.minimised === minimised) return;
  commit({ ...entries(), [game]: { ...prev, minimised } });
}

/** A game's entry as saved (null if none). */
export function getNowPlaying(game: NowPlayingGame): NowPlaying | null {
  return entries()[game] ?? null;
}

/**
 * The entry the bar shows (as a bar, or a chip when minimised): the latest
 * one not expired. Pass
 * the current pathname to leave out the game whose screen is open (on the
 * Link screen the bar can still show Combine, never Link).
 */
export function pickNowPlaying(all: Entries, here?: string, now = Date.now()): NowPlaying | null {
  let best: NowPlaying | null = null;
  for (const g of GAMES) {
    const e = all[g];
    if (!e || (e.expiresAt !== undefined && e.expiresAt <= now)) continue;
    if (here !== undefined && here === e.href.pathname) continue;
    if (!best || e.updatedAt > best.updatedAt) best = e;
  }
  return best;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The entry to show, re-rendering when it changes; `here` is the current
 * pathname (see `pickNowPlaying`). Null when nothing is in progress.
 */
export function useNowPlaying(here?: string): NowPlaying | null {
  // Web server render: nothing playing, so the HTML never carries a bar.
  const all = useSyncExternalStore(subscribe, entries, () => EMPTY);
  return pickNowPlaying(all, here);
}
