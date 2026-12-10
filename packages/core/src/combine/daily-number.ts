/**
 * The daily's number and date label (T-0582), shared by Combine's daily
 * intro on the web and in the app. The number counts from the same day #1
 * as Link's (2026-10-27, the prototype's first daily), so the two dailies
 * on one day carry the same number. Pure: no locale, no clock.
 */

/** Day #1 of the dailies. Link's `dayNumber` (src/graph/link.ts) uses it too. */
export const DAILY_EPOCH = "2026-10-27";

const DAY_MS = 86_400_000;

function utcMs(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/** The daily's number for a day key (YYYY-MM-DD): 2026-10-27 is #1. */
export function dailyNumber(day: string): number {
  return Math.round((utcMs(day) - utcMs(DAILY_EPOCH)) / DAY_MS) + 1;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Thu 11 Dec" for 2026-12-11, as the app's Link start card writes it. */
export function dailyDateLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  return `${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
}
