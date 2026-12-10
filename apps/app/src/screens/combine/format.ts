import type { CatalogItem, Mission } from './api';

/**
 * Display text and constants the board shows, mirrored from the web board
 * (src/combine/missions.ts, src/combine/engine.ts). Labels only: the
 * server decides every rule, so a drift here shows a wrong label, never a
 * wrong move.
 */

export const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Lives an endless run starts with (engine START_LIVES). */
export const START_LIVES = 3;
/** Missions per level (engine MISSIONS_PER_LEVEL). */
export const MISSIONS_PER_LEVEL = 3;
/** Wipe unlocks at this 0-based chapter (engine WIPE_UNLOCK_CHAPTER). */
export const WIPE_UNLOCK_CHAPTER = 2;
/** Turns left at which a mission's counter turns urgent. */
export const URGENT_TURNS = 5;

/** The player's local day, YYYY-MM-DD (local-midnight dailies, T-0436). */
export function dailyKeyFor(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** "Dec 10" from a day key, as the web's mode button shows it. */
export function shortDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return day;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** The device's best score per mode, theme and endless score season (the
 *  web keys its localStorage best by season too, T-0459). The season comes
 *  from the server with the run. */
export const bestKey = (theme: string, mode: string, season: number) => `combine:best:${mode}:${theme}:s${season}`;

export function turnsLeft(m: Mission, moves: number): number | null {
  return m.turns == null ? null : Math.max(0, m.dealtAt + m.turns - moves);
}

const HELPER_NAMES = { swaps: 'swap', hints: 'hint', pulls: 'pull', mv: 'move' } as const;

/** "+400" or "+400 · +1 swap". */
export function missionReward(m: Mission): string {
  return m.helper ? `+${m.reward} · +1 ${HELPER_NAMES[m.helper]}` : `+${m.reward}`;
}

/** Short text for a mission card. */
export function missionLabel(m: Mission, items: ReadonlyMap<string, CatalogItem>): string {
  const label =
    m.kind === 'make'
      ? `Make ${(m.target && items.get(m.target)?.name) || 'something'}`
      : m.kind === 'kind'
        ? `Make ${m.need} ${m.target ?? 'things'}`
        : m.kind === 'ship'
          ? `Make ${m.need} finished things`
          : m.kind === 'chain'
            ? 'Make a chain'
            : `Make ${m.need} new things`;
  return cap(label);
}

export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}:${String(s % 60).padStart(2, '0')}`;
}
