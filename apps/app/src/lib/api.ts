/**
 * Read-only client for the Made Of API (the Next app's /api routes).
 *
 * Types come from the shared zod contract, `@made-of/contract`
 * (packages/contract at the repo root, T-0541). The exported names below are
 * the ones the screens use; each is inferred from the route's schema, so a
 * contract change shows up here as a type error rather than drift.
 *
 * The imports are type-only, so zod stays out of the bundle. In development
 * each response is also checked against its schema (`devCheck`), and a
 * mismatch is logged as a warning; production builds drop that code.
 *
 * Where requests go:
 * - EXPO_PUBLIC_API_URL, when set (e.g. a staging API).
 * - Otherwise, in development, the Metro dev server itself: its
 *   src/app/api/[...path]+api.ts route forwards /api/* to the Next app
 *   (API_ORIGIN, default http://localhost:3000). Web uses the same origin;
 *   native uses the Metro host, so a phone needs only Metro to be
 *   reachable, over LAN or `expo start --tunnel`. No CORS, one port.
 */
import type * as Contract from '@made-of/contract';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import type { z } from 'zod';

import { apiFetch } from '@/lib/cookies';

type Response<R extends { response: z.ZodType }> = z.infer<R['response']>;

export type ItemCard = z.infer<typeof Contract.ItemCard>;

/** One row of `GET /api/search`. */
export type SearchResult = Response<typeof Contract.Search>['results'][number];

/** `GET /api/view/:code`, the Explore page's one-item neighbourhood. */
export type ExploreView = Response<typeof Contract.ExploreViewContract>;
export type ExploreItem = ExploreView['item'];
export type ExploreEdge = ExploreView['up'][number];

export type LinkType = z.infer<typeof Contract.LinkType>;

/** `GET /api/link`: today's puzzle. */
export type LinkDaily = Response<typeof Contract.LinkDaily>;

/**
 * `GET /api/link/daily/leaderboard`: top 100, ranked by moves, then hints,
 * then time. Rows carry a public handle only, never a user id or email.
 */
export type LinkLeaderboard = Response<typeof Contract.LinkDailyLeaderboard>;
export type LinkLeaderboardRow = LinkLeaderboard['rows'][number];

/**
 * `GET /api/combine/daily/leaderboard`: top 100, one row per player; ranks
 * on core found, then turns. Handles only.
 */
export type CombineLeaderboard = Response<typeof Contract.CombineDailyLeaderboard>;
export type CombineLeaderboardRow = CombineLeaderboard['rows'][number];

/** The themes with a daily leaderboard (the route's THEMES). */
export type CombineDailyTheme = NonNullable<
  z.infer<(typeof Contract.CombineDailyLeaderboard)['query']>['theme']
>;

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

/** Picks a response schema out of the contract module (dev checks only). */
type PickSchema = (contract: typeof Contract) => z.ZodType;

async function get<T>(path: string, schema: PickSchema): Promise<T> {
  const url = `${apiBase()}${path}`;
  const res = await apiFetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new ApiError(res.status, url);
  const body: unknown = await res.json();
  if (__DEV__) devCheck(url, body, schema);
  return body as T;
}

/**
 * Development only: parse the body with the contract's schema and warn on a
 * mismatch, so server drift shows up in the console. The require sits inside
 * `if (__DEV__)`, which production builds fold away, so zod and the schemas
 * are never bundled for release.
 */
function devCheck(url: string, body: unknown, schema: PickSchema) {
  if (__DEV__) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const contract = require('@made-of/contract') as typeof Contract;
    const result = schema(contract).safeParse(body);
    if (!result.success) {
      console.warn(`[contract] ${url} does not match @made-of/contract`, result.error.issues);
    }
  }
}

export const api = {
  linkToday: () => get<LinkDaily>('/api/link', (c) => c.LinkDaily.response),
  search: (q: string) =>
    get<Response<typeof Contract.Search>>(
      `/api/search?q=${encodeURIComponent(q)}`,
      (c) => c.Search.response,
    ).then((r) => r.results),
  view: (code: string) =>
    get<ExploreView>(
      `/api/view/${encodeURIComponent(code)}`,
      (c) => c.ExploreViewContract.response,
    ),
  /** Public; `day` is a YYYY-MM-DD key. */
  linkLeaderboard: (day: string) =>
    get<LinkLeaderboard>(
      `/api/link/daily/leaderboard?day=${encodeURIComponent(day)}`,
      (c) => c.LinkDailyLeaderboard.response,
    ),
  /** Public; `day` is a YYYY-MM-DD key. */
  combineLeaderboard: (day: string, theme: CombineDailyTheme = 'everything') =>
    get<CombineLeaderboard>(
      `/api/combine/daily/leaderboard?day=${encodeURIComponent(day)}&theme=${encodeURIComponent(theme)}`,
      (c) => c.CombineDailyLeaderboard.response,
    ),
};
