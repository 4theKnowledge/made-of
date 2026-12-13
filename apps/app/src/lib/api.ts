/**
 * The app's client for the Made Of API, on the shared typed client
 * (`apiClient` from `@made-of/contract/client`, T-0568, T-0578).
 *
 * Route keys, params, bodies and results are typed from the zod contract
 * (`@made-of/contract`, packages/contract at the repo root). The exported
 * names below are the ones the screens use; each is inferred from the
 * route's schema, so a contract change shows up here as a type error
 * rather than drift.
 *
 * The contract's runtime half (zod and the schemas) stays out of release
 * builds: the client module itself imports types only, and the route map
 * it validates against is required inside `if (__DEV__)`, which production
 * builds fold away. In development every JSON response is checked against
 * its route's schema and a mismatch is logged as a warning.
 *
 * Requests go through `apiFetch` (the native cookie jar, lib/cookies.ts).
 * Where they go:
 * - EXPO_PUBLIC_API_URL, when set (e.g. a staging API).
 * - Otherwise, in development, the Metro dev server itself: its
 *   src/app/api/[...path]+api.ts route forwards /api/* to the Next app
 *   (API_ORIGIN, default http://localhost:3000). Web uses the same origin;
 *   native uses the Metro host, so a phone needs only Metro to be
 *   reachable, over LAN or `expo start --tunnel`. No CORS, one port.
 */
import type * as Contract from '@made-of/contract';
import {
  apiClient,
  ApiError as ContractApiError,
  type ApiClient,
  type ApiClientOptions,
} from '@made-of/contract/client';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import type { z } from 'zod';

import { apiFetch } from '@/lib/cookies';
import { signInRequired } from '@/lib/sign-in';

type Response<R extends { response: z.ZodType }> = z.infer<R['response']>;

export type ItemCard = z.infer<typeof Contract.ItemCard>;

/** One row of `GET /api/search`. */
export type SearchResult = Response<typeof Contract.Search>['results'][number];

/** `GET /api/items/directory`: every live item A to Z, names and tiles only (T-0563). */
export type Directory = Response<typeof Contract.ItemsDirectory>;
export type DirectoryEntry = Directory['items'][number];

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

/** `GET /api/links/:code/evidence`: the evidence and sources for one link. */
export type LinkEvidence = Response<typeof Contract.LinkEvidence>;

/** `GET /api/banners/active`: at most one live banner meant for this caller. */
export type ActiveBanner = NonNullable<Response<typeof Contract.BannerActive>['banner']>;

export type FeedbackType = z.infer<typeof Contract.FeedbackType>;

/** `GET /api/account/stats`: the signed-in player's stats. */
export type AccountStats = Response<typeof Contract.AccountStats>;
export type NotificationPref = z.infer<typeof Contract.NotificationPref>;

/** `GET /api/account/collections`: the Collections page (live items only). */
export type AccountCollections = Response<typeof Contract.AccountCollections>;
export type CollectionScope = AccountCollections['endless'];
export type CollectionItem = CollectionScope['items'][number];

/** `GET /api/account/combine`: the Run history page (finished runs only). */
type AccountCombineResponse = Response<typeof Contract.AccountCombine>;
/** A finished run as the app lists it: never Fast, which the app has
 *  dropped for good (T-0745). The server still lists old Fast runs (the
 *  web shows them); `accountRunHistory` filters them out. */
export type RunHistoryRun = Omit<AccountCombineResponse['runs'][number], 'mode'> & { mode: 'endless' | 'daily' };
export type AccountRunHistory = Omit<AccountCombineResponse, 'runs'> & { runs: RunHistoryRun[] };

/** `GET /api/home`: the Play tab in one request (T-0578). */
export type Home = Response<typeof Contract.Home>;
/** One active Combine run as "continue a run" shows it: no seed, no state. */
export type RunSummary = Home['runs'][number];

/** `GET /api/leaderboard`: the days, their targets and the viewer's handle. */
export type LeaderboardView = Response<typeof Contract.Leaderboard>;

/** `GET /api/version`: the build, the Combine engine and the version gate. */
export type VersionInfo = Response<typeof Contract.Version>;

/**
 * Better Auth's `GET /api/auth/get-session` user (not in the contract: it's
 * the auth library's own route). Only the fields the Account tab shows.
 */
export interface SessionUser {
  id: string;
  email: string;
  emailVerified: boolean;
  createdAt: string;
  tier?: string | null;
  role?: string | null;
  handle?: string | null;
  handleLockedAt?: string | null;
}

/** Up / down labels per link type, as on the web item page. */
export const LinkLabel: Record<LinkType, { up: string; down: string }> = {
  f: { up: 'Made from', down: 'Goes into' },
  w: { up: 'Made with', down: 'Used to make' },
  n: { up: 'Depends on', down: 'Makes possible' },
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
  /** The body's `error` string, when the server sent one. */
  serverMessage: string | null = null;
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} from ${url}`);
  }
}

let shared: ApiClient | null = null;

/** The typed client, made on first use (dev: validating, warn only). */
function client(): ApiClient {
  if (shared) return shared;
  const options: ApiClientOptions = {};
  if (__DEV__) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { routes } = require('@made-of/contract/routes') as typeof import('@made-of/contract/routes');
    options.validate = { routes, onInvalid: 'warn' };
  }
  shared = apiClient(apiBase(), { fetch: apiFetch }, options);
  return shared;
}

/** The contract client's error as the screens know it: status, url and the server's message. */
function screenError(e: unknown): unknown {
  if (!(e instanceof ContractApiError)) return e;
  const err = new ApiError(e.status, e.url);
  err.serverMessage = e.serverMessage;
  if (e.status === 401 && e.serverMessage === 'sign_in_required') signInRequired();
  return err;
}

/** Call a contract route; non-2xx throws this module's ApiError. */
const call: ApiClient['call'] = (key, ...args) =>
  client()
    .call(key, ...args)
    .catch((e: unknown) => {
      throw screenError(e);
    });

/**
 * Better Auth's own routes and the dev sign-in aren't in the contract
 * (exempt prefixes): a plain request, throwing ApiError with the server's
 * message. An empty body is null.
 */
async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const url = `${apiBase()}${path}`;
  const res = await apiFetch(url, {
    method,
    headers: { accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    const err = new ApiError(res.status, url);
    const msg = (parsed as { error?: unknown } | null)?.error;
    err.serverMessage = typeof msg === 'string' ? msg : null;
    throw err;
  }
  return parsed as T;
}

export const api = {
  linkToday: () => call('GET /api/link'),
  search: (q: string) => call('GET /api/search', { query: { q } }).then((r) => r.results),
  /** Public; the Directory's list (live, non-canary items, no links). */
  directory: () => call('GET /api/items/directory').then((r) => r.items),
  view: (code: string) => call('GET /api/view/[code]', { params: { code } }),
  /** Public; `day` is a YYYY-MM-DD key. */
  linkLeaderboard: (day: string) => call('GET /api/link/daily/leaderboard', { query: { day } }),
  /** Public; `day` is a YYYY-MM-DD key. */
  combineLeaderboard: (day: string, theme: CombineDailyTheme = 'everything') =>
    call('GET /api/combine/daily/leaderboard', { query: { day, theme } }),
  /** Public; the evidence and sources behind one link. */
  evidence: (linkCode: string) => call('GET /api/links/[code]/evidence', { params: { code: linkCode } }),
  /** Public; audience filtering happens on the server. */
  banner: () => call('GET /api/banners/active').then((r) => r.banner),
  /** Anyone may send feedback, except recipe suggestions (signed in). 429 after a burst. */
  feedback: (type: FeedbackType, payload: Record<string, unknown>, url?: string) =>
    call('POST /api/feedback', { body: { type, payload, ...(url ? { url } : {}) } }).then(() => ({ ok: true as const })),
  /** The signed-in user, or null when signed out. */
  session: () =>
    send<{ user: SessionUser } | null>('GET', '/api/auth/get-session').then((r) => r?.user ?? null),
  signOut: () => send<unknown>('POST', '/api/auth/sign-out', {}),
  accountStats: () => call('GET /api/account/stats'),
  accountCollections: () => call('GET /api/account/collections'),
  accountRunHistory: (): Promise<AccountRunHistory> =>
    call('GET /api/account/combine').then((r) => {
      const runs = r.runs.filter((x): x is typeof x & RunHistoryRun => x.mode !== 'fast');
      const kept = new Set(runs.map((x) => x.theme));
      return { ...r, runs, themes: r.themes.filter((t) => kept.has(t.code)) };
    }),
  notifications: () => call('GET /api/account/notifications').then((r) => r.prefs),
  setNotification: (pref: Pick<NotificationPref, 'kind' | 'channel'>, enabled: boolean) =>
    call('PUT /api/account/notifications', { body: { kind: pref.kind, channel: pref.channel, enabled } }).then(
      (r) => r.prefs,
    ),
  rerollHandle: () => call('PATCH /api/account/handle').then((r) => r.handle),
  keepHandle: (handle: string) => call('POST /api/account/handle', { body: { handle } }).then((r) => r.handle),
  setTimezone: (timezone: string) => call('POST /api/account/timezone', { body: { timezone } }),
  deleteAccount: () => call('DELETE /api/account'),
  /** Development only (404 in production): the web's keyless "Dev sign in". */
  devSignIn: (email: string) => send<{ ok: true }>('POST', '/api/dev/sign-in', { email }),

  // Phase 3 data endpoints (T-0578).
  /**
   * The Play tab in one request; `day` is the player's local day. A device
   * clock far enough off that the server calls the day closed gets the
   * server's UTC day instead, as Link's daily does.
   */
  home: (day: string) =>
    call('GET /api/home', { query: { day } }).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 400) return call('GET /api/home');
      throw e;
    }),
  /** The leaderboard page's days, targets and the viewer's handle. */
  leaderboard: () => call('GET /api/leaderboard'),
  /** The signed-in player's place on a day's Link board, or null. */
  linkRank: (day: string) => call('GET /api/link/daily/rank', { query: { day } }).then((r) => r.rank),
  /** The build, the Combine engine and the oldest app version served (the version gate). */
  version: () => call('GET /api/version'),
};
