import { api } from '@/lib/api';
import { getSettings, setSetting } from '@/lib/settings';
import { raiseStars, readStars } from '../../../../../packages/core/src/match/engine';
import { MATCH_LEVELS } from '../../../../../packages/core/src/match/levels';

/**
 * Forge progress on the account (T-0828). The device settings
 * (`matchCleared`, `matchStars`, by level position) stay what the screen
 * reads; the account keeps the best stars by level id. A sync takes the
 * better of the two both ways, so nothing is lost on either side: a new
 * phone gets the account's levels, and wins from before (or while offline)
 * go up. Guests have a silent account too, which merges into a real one
 * on sign-in.
 */

type Best = { level: string; stars: number }[];

const INDEX = new Map(MATCH_LEVELS.map((l, i) => [l.id, i]));

/** The device's wins by level id; a level cleared before stars counts as 1. */
function deviceBest(): Map<string, number> {
  const s = getSettings();
  const out = new Map<string, number>();
  for (let i = 0; i < Math.min(s.matchCleared, MATCH_LEVELS.length); i++) {
    out.set(MATCH_LEVELS[i].id, Math.max(1, readStars(s.matchStars, i)));
  }
  return out;
}

/** Raise the device's progress to the account's. */
function adopt(best: Best): void {
  const s = getSettings();
  let stars = s.matchStars;
  let cleared = s.matchCleared;
  for (const { level, stars: n } of best) {
    const i = INDEX.get(level);
    // A level this build doesn't ship (renamed, or newer than the app) waits on the account.
    if (i == null) continue;
    stars = raiseStars(stars, i, n);
    cleared = Math.max(cleared, i + 1);
  }
  if (stars !== s.matchStars) setSetting('matchStars', stars);
  if (cleared !== s.matchCleared) setSetting('matchCleared', cleared);
}

let inflight: Promise<void> | null = null;

/** Merge the account's progress and this device's. Quiet on failure: the next visit tries again. */
export function syncForge(): Promise<void> {
  inflight ??= (async () => {
    const remote = await api.forgeProgress();
    adopt(remote);
    const have = new Map(remote.map((r) => [r.level, r.stars]));
    const missing = [...deviceBest()]
      .filter(([level, stars]) => stars > (have.get(level) ?? 0))
      .map(([level, stars]) => ({ level, stars }));
    if (missing.length) adopt(await api.forgeWins(missing.slice(0, 50)));
  })()
    .catch(() => undefined)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Record a win as it happens; a failure is picked up by the next sync. */
export function recordWin(level: string, stars: number): void {
  if (stars < 1) return;
  api.forgeWins([{ level, stars }]).then(adopt, () => undefined);
}
