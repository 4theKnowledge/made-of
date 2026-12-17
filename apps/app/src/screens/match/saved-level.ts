import { deviceStore } from '@/lib/device-store';
import type { MatchLevel, MatchState } from '../../../../../packages/core/src/match/engine';

/**
 * The Recipe match level in progress on this device (T-0827), so leaving
 * the screen or the app doesn't throw a level away. One at a time: starting
 * another level replaces it. Saved as soon as a move is played, before its
 * animation, and cleared when the level ends.
 */
const KEY = 'made-of.match.in-progress.v1';

interface Saved {
  level: string;
  state: MatchState;
}

function read(): Saved | null {
  try {
    const raw = deviceStore.get(KEY);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
}

/** The saved game for this level, if it's still playable with the level as it ships now. */
export function savedGame(level: MatchLevel): MatchState | null {
  const saved = read();
  if (!saved || saved.level !== level.id || saved.state?.status !== 'playing') return null;
  // An update may have changed the level: every tile must still be one it can hold.
  const known = new Set([...level.base, ...level.recipes.flatMap((r) => [...r.parts, r.makes])]);
  const board = saved.state.board;
  if (!Array.isArray(board) || !board.every((row) => Array.isArray(row) && row.every((t) => t && known.has(t.item)))) return null;
  if (saved.state.movesLeft > level.moves) return null;
  return saved.state;
}

/** The id of the level with a game in progress, for the list. */
export const savedLevelId = (): string | null => {
  const saved = read();
  return saved?.state?.status === 'playing' ? saved.level : null;
};

export function saveGame(level: MatchLevel, state: MatchState): void {
  if (state.status === 'playing') deviceStore.set(KEY, JSON.stringify({ level: level.id, state } satisfies Saved));
  else clearGame();
}

export function clearGame(): void {
  deviceStore.set(KEY, '');
}
