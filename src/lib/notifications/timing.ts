/**
 * When to send a player their daily reminder (T-0432, simplified in
 * T-0440). Pure, so it can be tested without a clock or a database.
 *
 * Dailies roll over at each player's local midnight (T-0436), so the rule
 * is a fixed local time:
 *   - Send at 10:00 in the player's time zone (UTC when none is saved).
 *   - The cron runs hourly, so a send is due any time from 10:00 to 12:59.
 *     One missed cron run still sends; the send log stops a second one.
 *   - At 10:00 local there are always 14 h of the player's daily left.
 */

export const SEND_AT_MIN = 10 * 60;
export const SEND_WINDOW_MIN = 180;

export type SkipReason = "before" | "after";

export type ReminderDecision = { due: true } | { due: false; reason: SkipReason };

/** Minutes since local midnight at `at` in `timeZone`. Unknown or invalid
 *  zones fall back to UTC. */
export function localMinutes(at: Date, timeZone: string | null): number {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timeZone ?? "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(at);
  } catch {
    return at.getUTCHours() * 60 + at.getUTCMinutes();
  }
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return (h % 24) * 60 + m;
}

/** True when `timeZone` is a zone this runtime understands. */
export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || timeZone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Decide whether a reminder is due right now. */
export function reminderDue(opts: { now: Date; timeZone: string | null }): ReminderDecision {
  const local = localMinutes(opts.now, opts.timeZone);
  if (local < SEND_AT_MIN) return { due: false, reason: "before" };
  if (local >= SEND_AT_MIN + SEND_WINDOW_MIN) return { due: false, reason: "after" };
  return { due: true };
}

/** Whole hours left until local midnight (the end of the player's daily). */
export function hoursLeftToday(now: Date, timeZone: string | null): number {
  return Math.floor((24 * 60 - localMinutes(now, timeZone)) / 60);
}
