/**
 * Which daily is "today" (T-0436). Each player's daily runs from their own
 * local midnight to the next, so at any instant two or three day keys are
 * "today" somewhere in the world. Pure and client-safe.
 *
 * Real time zones run from UTC−12 to UTC+14, so key D:
 *   - opens at local midnight in UTC+14 → D−1 10:00 UTC
 *   - closes at local midnight in UTC−12 → D+1 12:00 UTC
 * The keys open at `now` are [utcDate(now − 12 h), utcDate(now + 14 h)].
 *
 * The browser picks its own key (`localDayKey`); the server only checks
 * the key is open (`isOpenDay` / `resolveClientDay`).
 */

const HOUR_MS = 3_600_000;
/** Earliest real offset (UTC−12). */
export const WEST_OFFSET_H = -12;
/** Latest real offset (UTC+14). */
export const EAST_OFFSET_H = 14;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The UTC date as a `YYYY-MM-DD` key. Not "today's daily" for a player:
 *  dailies roll over at each player's local midnight (T-0436), so use
 *  `localDayKey()` in the browser and the open-day helpers below on the
 *  server. This is the fallback key (always open) and the base for
 *  the open-day window. */
export function utcDayKey(now: Date = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** True for a well-formed `YYYY-MM-DD` that is a real calendar date. */
export function isDayKey(v: unknown): v is string {
  if (typeof v !== "string" || !DAY_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** The oldest key still open somewhere (local date in UTC−12). */
export function earliestOpenDay(now: Date = new Date()): string {
  return utcDayKey(new Date(now.getTime() + WEST_OFFSET_H * HOUR_MS));
}

/** The newest key already open somewhere (local date in UTC+14). */
export function latestOpenDay(now: Date = new Date()): string {
  return utcDayKey(new Date(now.getTime() + EAST_OFFSET_H * HOUR_MS));
}

/** Every key open right now, oldest first (two or three keys). */
export function openDays(now: Date = new Date()): string[] {
  const first = earliestOpenDay(now);
  const last = latestOpenDay(now);
  const out: string[] = [];
  for (let d = first; d <= last; d = shiftDay(d, 1)) out.push(d);
  return out;
}

/** True when `day` is "today" in some real time zone right now. */
export function isOpenDay(day: string, now: Date = new Date()): boolean {
  return isDayKey(day) && day >= earliestOpenDay(now) && day <= latestOpenDay(now);
}

/** True once `day` has ended everywhere. */
export function isClosedDay(day: string, now: Date = new Date()): boolean {
  return day < earliestOpenDay(now);
}

/** True while `day` hasn't started anywhere yet. */
export function isFutureDay(day: string, now: Date = new Date()): boolean {
  return day > latestOpenDay(now);
}

/** A day key sent by a client, if it's open right now; otherwise the UTC
 *  date (always open), so stale clients that send nothing still work. */
export function resolveClientDay(raw: unknown, now: Date = new Date()): string {
  return typeof raw === "string" && isOpenDay(raw, now) ? raw : utcDayKey(now);
}

/** Today's key on this device (browser local time). */
export function localDayKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Today's key in an IANA zone. Unknown or missing zones fall back to UTC. */
export function dayKeyInZone(now: Date, timeZone: string | null | undefined): string {
  if (!timeZone) return utcDayKey(now);
  try {
    // en-CA formats dates as YYYY-MM-DD.
    const s = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
    return isDayKey(s) ? s : utcDayKey(now);
  } catch {
    return utcDayKey(now);
  }
}

/** Milliseconds until the next local midnight on this device. */
export function msUntilLocalMidnight(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return Math.max(0, next.getTime() - now.getTime());
}

/** `day` moved by `n` calendar days. */
export function shiftDay(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** One open day's daily as the Combine page ships it to the browser. */
export interface DailyDayInfo {
  /** Payload seed, used to reject a local save from a rebuilt day. */
  seed: number;
  /** Core list; empty when the solver couldn't fill the day (T-0329). */
  manifest: string[];
  partnerBias: number | null;
  bonus: string[] | null;
}

/** What the board needs for one day's daily. A day with no payload in
 *  the page comes back as `missing` (the page is older than the day). */
export interface DailyForDay {
  seed: number | null;
  manifest: string[] | null;
  partnerBias: number | null;
  bonus: string[] | null;
  /** The day exists but has nothing to find. */
  empty: boolean;
  /** The page has no payload for this day. */
  missing: boolean;
}

export function dailyForDay(
  dailies: Record<string, DailyDayInfo>,
  day: string,
): DailyForDay {
  const d = dailies[day];
  if (!d) return { seed: null, manifest: null, partnerBias: null, bonus: null, empty: false, missing: true };
  return {
    seed: d.seed,
    manifest: d.manifest.length > 0 ? d.manifest : null,
    partnerBias: d.partnerBias,
    bonus: d.bonus && d.bonus.length > 0 ? d.bonus : null,
    empty: d.manifest.length === 0,
    missing: false,
  };
}
