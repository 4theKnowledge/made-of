/**
 * Read-only client for the Made Of API (the Next app's /api routes).
 *
 * Types mirror the zod contracts in the repo's src/contract (items.ts,
 * link.ts). They're copied by hand for now; Phase 2 moves the contracts
 * into a shared package and this file imports them instead.
 *
 * Where requests go:
 * - Web: same origin. src/app/api/[...path]+api.ts forwards /api/* to the
 *   Next app (API_ORIGIN, default http://localhost:3000), so there's no CORS.
 * - Native: EXPO_PUBLIC_API_URL if set (e.g. http://192.168.1.20:3000).
 *   Otherwise the Metro host with port 3000, which works when the phone and
 *   the dev machine share a network and Metro runs in LAN mode.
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

/** Up / down labels per link type, as on the web item page. */
export const LinkLabel: Record<LinkType, { up: string; down: string }> = {
  f: { up: 'Made from', down: 'Goes into' },
  w: { up: 'Made with', down: 'Used to make' },
  n: { up: 'Needs', down: 'Needed by' },
  s: { up: 'Comes from', down: 'Source of' },
  e: { up: 'Evolved from', down: 'Evolved into' },
};

export function apiBase(): string {
  if (Platform.OS === 'web') return '';
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, '');
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return host ? `http://${host}:3000` : 'http://localhost:3000';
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
};
