/**
 * The public Combine reads the Play tab needs before the Combine screen
 * exists. Types mirror packages/contract/src/combine.ts (CombineThemes,
 * CombineDailyStatus) by hand for now.
 */
import { apiBase } from '@/lib/api';
import { apiFetch } from '@/lib/cookies';

export interface CombineTheme {
  code: string;
  label: string;
  description: string;
  memberCount: number;
}

async function get<T>(path: string): Promise<T> {
  const res = await apiFetch(`${apiBase()}${path}`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const combineApi = {
  /** Published themes with at least one member. */
  themes: () => get<{ themes: CombineTheme[] }>('/api/combine/themes').then((r) => r.themes),
  /** `finished` is null signed out: only the device knows a guest's finish. */
  dailyStatus: (day: string) =>
    get<{ finished: boolean | null }>(`/api/combine/daily/status?day=${encodeURIComponent(day)}`).then((r) => r.finished),
};
