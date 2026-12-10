/**
 * Read-only client for the Made Of API (the Next app's /api routes).
 *
 * Types mirror the zod contracts in the repo's src/contract (items.ts,
 * link.ts, combine.ts). They're copied by hand for now; Phase 2 moves the contracts
 * into a shared package and this file imports them instead.
 *
 * Where requests go:
 * - EXPO_PUBLIC_API_URL, when set (e.g. a staging API).
 * - Otherwise, in development, the Metro dev server itself: its
 *   src/app/api/[...path]+api.ts route forwards /api/* to the Next app
 *   (API_ORIGIN, default http://localhost:3000). Web uses the same origin;
 *   native uses the Metro host, so a phone needs only Metro to be
 *   reachable, over LAN or `expo start --tunnel`. No CORS, one port.
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import type { Tier } from '@/constants/theme';

export interface ItemCard {
  code: string;
  name: string;
  tier: Tier;
  kind: string;
  symbol: string | null;
}

export interface SearchResult extends ItemCard {
  slug: string;
}

export interface ExploreItem extends SearchResult {
  firstAppeared: string | null;
  firstAppearedYa: number | null;
  fact: string;
}

export type LinkType = 'f' | 'w' | 'n' | 's' | 'e';

export interface ExploreEdge {
  type: LinkType;
  confidence: 'established' | 'strong' | 'debated' | 'hypothesis';
  recipeId: string | null;
  linkCode: string;
  hasEvidence: boolean;
  item: ExploreItem;
}

export interface ExploreView {
  item: ExploreItem;
  recipes: { id: string; label: string | null; position: number }[];
  up: ExploreEdge[];
  down: ExploreEdge[];
  originChain: ExploreItem[];
  ancestorCount: number;
  stepsFromBigBang: number | null;
}

export interface LinkDaily {
  date: string;
  number: number;
  start: ItemCard;
  goal: ItemCard;
  par: number;
}

/** One row of `GET /api/link/daily/leaderboard` (LinkDailyLeaderboard). */
export interface LinkLeaderboardRow {
  /** Public handle only; never a user id or email. */
  handle: string | null;
  moves: number;
  par: number;
  hints: number;
  durationMs: number | null;
}

export interface LinkLeaderboard {
  day: string;
  /** Top 100, ranked by moves, then hints, then time. */
  rows: LinkLeaderboardRow[];
}

/** One row of `GET /api/combine/daily/leaderboard` (CombineDailyLeaderboard). */
export interface CombineLeaderboardRow {
  /** Public handle only; never a user id or email. */
  handle: string | null;
  manifestFound: number;
  manifestSize: number;
  bonusFound: number;
  bonusSize: number;
  turns: number;
  durationMs: number | null;
  score: number;
}

export interface CombineLeaderboard {
  day: string;
  theme: string;
  /** Top 100, one row per player; ranks on core found, then turns. */
  rows: CombineLeaderboardRow[];
}

/** The only theme with a daily leaderboard (the route's THEMES). */
export type CombineDailyTheme = 'everything';

/** Up / down labels per link type, as on the web item page. */
export const LinkLabel: Record<LinkType, { up: string; down: string }> = {
  f: { up: 'Made from', down: 'Goes into' },
  w: { up: 'Made with', down: 'Used to make' },
  n: { up: 'Needs', down: 'Needed by' },
  s: { up: 'Comes from', down: 'Source of' },
  e: { up: 'Evolved from', down: 'Evolved into' },
};

export function apiBase(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, '');
  if (Platform.OS === 'web') return '';
  const host = Constants.expoConfig?.hostUri;
  if (!host) return 'http://localhost:8081';
  // LAN Metro is host:port over http; the tunnel (*.on.expo.app) has no
  // port and is https only.
  const port = host.split(':')[1];
  return port && port !== '443' ? `http://${host}` : `https://${host.replace(/:443$/, '')}`;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} from ${url}`);
  }
}

async function get<T>(path: string): Promise<T> {
  const url = `${apiBase()}${path}`;
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new ApiError(res.status, url);
  return (await res.json()) as T;
}

export const api = {
  linkToday: () => get<LinkDaily>('/api/link'),
  search: (q: string) =>
    get<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(q)}`).then((r) => r.results),
  view: (code: string) => get<ExploreView>(`/api/view/${encodeURIComponent(code)}`),
  /** Public; `day` is a YYYY-MM-DD key. */
  linkLeaderboard: (day: string) =>
    get<LinkLeaderboard>(`/api/link/daily/leaderboard?day=${encodeURIComponent(day)}`),
  /** Public; `day` is a YYYY-MM-DD key. */
  combineLeaderboard: (day: string, theme: CombineDailyTheme = 'everything') =>
    get<CombineLeaderboard>(
      `/api/combine/daily/leaderboard?day=${encodeURIComponent(day)}&theme=${encodeURIComponent(theme)}`,
    ),
};
