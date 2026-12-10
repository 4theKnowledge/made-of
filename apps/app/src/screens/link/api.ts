/**
 * Link API calls for the native daily (T-0542). Types mirror
 * packages/contract/src/link.ts by hand for now; a later cleanup moves the
 * app onto @made-of/contract.
 *
 * The answer path never reaches the app: every move, hint and give-up is
 * a server call, and only the one-step hint or the post-give-up way comes
 * back. Guests need no identity: the puzzle is named by its day, moves are
 * checked for adjacency only, and nothing is tallied without a session.
 */
import { apiBase, type ExploreView, type ItemCard } from '@/lib/api';

export type { ExploreView, ItemCard };

export type MoveDelta = 'closer' | 'same' | 'further';

export interface LinkPuzzle {
  date: string;
  number: number;
  start: ItemCard;
  goal: ItemCard;
  par: number;
}

export interface LinkNeighbour extends ItemCard {
  closed: boolean;
  isGoal: boolean;
}

export type MoveResult =
  | { ok: true; done: boolean; delta: MoveDelta; arrived: ItemCard; neighbours: LinkNeighbour[] }
  | { ok: false; reason: 'closed'; name: string }
  | { ok: false; reason: 'not_adjacent' };

export interface Hint {
  code: string;
  name: string;
  recipeLabel: string | null;
}

/** One step of the way shown after giving up. */
export type WayStep = ItemCard & { edge: unknown };

export interface LinkResult {
  day: string;
  moves: number;
  par: number;
  hints: number;
  gaveUp: boolean;
  /** On the leaderboard: solved with every move tallied by the server (T-0508). */
  ranked: boolean;
  durationMs: number;
}

/** A request that came back with a non-2xx status. `status` 0 means offline. */
export class LinkApiError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      // Web: the session cookie, once the app can sign in. Native fetch
      // sends the platform cookie jar regardless.
      credentials: 'include',
    });
  } catch {
    throw new LinkApiError(0);
  }
  if (!res.ok) throw new LinkApiError(res.status);
  return (await res.json()) as T;
}

/** Which daily every call is about. */
const ref = (day: string) => ({ date: day });

export const linkApi = {
  /** The daily for `day` (the player's local day); falls back to the server's
   *  UTC day when that day isn't open yet or any more. */
  daily: async (day: string) => {
    try {
      return await call<LinkPuzzle>(`/api/link?day=${encodeURIComponent(day)}`);
    } catch (e) {
      if (e instanceof LinkApiError && e.status === 400) return call<LinkPuzzle>('/api/link');
      throw e;
    }
  },
  /** The bowtie around one item (the same view Explore uses). */
  view: (code: string) => call<ExploreView>(`/api/view/${encodeURIComponent(code)}`),
  /** Which of `at`'s neighbours are closed hubs, and which is the goal. */
  neighbours: (day: string, at: string) =>
    call<{ arrived: ItemCard; neighbours: LinkNeighbour[] }>('/api/link/neighbours', { at, ...ref(day) }),
  move: (day: string, from: string, to: string) => call<MoveResult>('/api/link/move', { from, to, ...ref(day) }),
  hint: (day: string, from: string) => call<{ hint: Hint | null }>('/api/link/hint', { from, ...ref(day) }),
  giveUp: (day: string) => call<{ steps: WayStep[] }>('/api/link/giveup', ref(day)),
  /** Signed out: always `{ result: null }`. */
  status: (day: string) => call<{ result: LinkResult | null }>(`/api/link/daily/status?day=${encodeURIComponent(day)}`),
  /** Needs a session (401 otherwise): the server scores from its own tally. */
  finish: (day: string, path: string[]) => call<{ result: LinkResult }>('/api/link/daily/finish', { day, path }),
};
