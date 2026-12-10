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
export type AccountRunHistory = Response<typeof Contract.AccountCombine>;
export type RunHistoryRun = AccountRunHistory['runs'][number];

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
  /** The body's `error` string, when a write failed with one. */
  serverMessage: string | null = null;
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

/** The server's `{ error }` message when it sent one, else null. */
async function errorOf(res: globalThis.Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { error?: unknown };
    return typeof body?.error === 'string' ? body.error : null;
  } catch {
    return null;
  }
}

/** A write (or a read whose failure the screen handles itself): throws ApiError with the server's message. */
async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const url = `${apiBase()}${path}`;
  const res = await apiFetch(url, {
    method,
    headers: { accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = new ApiError(res.status, url);
    err.serverMessage = await errorOf(res);
    throw err;
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

export const api = {
  linkToday: () => get<LinkDaily>('/api/link', (c) => c.LinkDaily.response),
  search: (q: string) =>
    get<Response<typeof Contract.Search>>(
      `/api/search?q=${encodeURIComponent(q)}`,
      (c) => c.Search.response,
    ).then((r) => r.results),
  /** Public; the Directory's list (live, non-canary items, no links). */
  directory: () => get<Directory>('/api/items/directory', (c) => c.ItemsDirectory.response).then((r) => r.items),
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
  /** Public; the evidence and sources behind one link. */
  evidence: (linkCode: string) =>
    get<LinkEvidence>(`/api/links/${encodeURIComponent(linkCode)}/evidence`, (c) => c.LinkEvidence.response),
  /** Public; audience filtering happens on the server. */
  banner: () =>
    get<Response<typeof Contract.BannerActive>>('/api/banners/active', (c) => c.BannerActive.response).then((r) => r.banner),
  /** Anyone may send feedback, except recipe suggestions (signed in). 429 after a burst. */
  feedback: (type: FeedbackType, payload: Record<string, unknown>, url?: string) =>
    send<{ ok: true }>('POST', '/api/feedback', { type, payload, ...(url ? { url } : {}) }),
  /** The signed-in user, or null when signed out. */
  session: () =>
    send<{ user: SessionUser } | null>('GET', '/api/auth/get-session').then((r) => r?.user ?? null),
  signOut: () => send<unknown>('POST', '/api/auth/sign-out', {}),
  accountStats: () => get<AccountStats>('/api/account/stats', (c) => c.AccountStats.response),
  accountCollections: () =>
    get<AccountCollections>('/api/account/collections', (c) => c.AccountCollections.response),
  accountRunHistory: () => get<AccountRunHistory>('/api/account/combine', (c) => c.AccountCombine.response),
  notifications: () =>
    get<Response<typeof Contract.AccountNotificationsGet>>('/api/account/notifications', (c) => c.AccountNotificationsGet.response).then(
      (r) => r.prefs,
    ),
  setNotification: (pref: Pick<NotificationPref, 'kind' | 'channel'>, enabled: boolean) =>
    send<{ prefs: NotificationPref[] }>('PUT', '/api/account/notifications', { kind: pref.kind, channel: pref.channel, enabled }).then(
      (r) => r.prefs,
    ),
  rerollHandle: () => send<{ ok: true; handle: string }>('PATCH', '/api/account/handle').then((r) => r.handle),
  keepHandle: (handle: string) => send<{ ok: true; handle: string }>('POST', '/api/account/handle', { handle }).then((r) => r.handle),
  setTimezone: (timezone: string) => send<{ ok: true }>('POST', '/api/account/timezone', { timezone }),
  deleteAccount: () => send<{ ok: true }>('DELETE', '/api/account'),
  /** Development only (404 in production): the web's keyless "Dev sign in". */
  devSignIn: (email: string) => send<{ ok: true }>('POST', '/api/dev/sign-in', { email }),
};
