/**
 * Day keys and labels for the leaderboard, copied from the web
 * (src/combine/daily-window.ts, src/lib/duration.ts and the chip label in
 * src/app/leaderboard/DailyLeaderboard.tsx) until the shared package lands.
 */

/** Today's key on this device (local time), as the web's `localDayKey`. */
export function localDayKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function prevDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** `count` day keys ending at `today`, newest first. */
export function lastDays(today: string, count = 7): string[] {
  const out = [today];
  while (out.length < count) out.push(prevDay(out[out.length - 1]));
  return out;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Today" for today; otherwise "Mon 3". */
export function chipLabel(day: string, isToday: boolean): string {
  if (isToday) return 'Today';
  const d = new Date(`${day}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()}`;
}

/** `4s`, `1m 23s`, `1h 02m 30s`, as the web's `formatDuration`. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  if (hours > 0) return `${hours}h ${pad(mins)}m ${pad(secs)}s`;
  if (mins > 0) return `${mins}m ${pad(secs)}s`;
  return `${secs}s`;
}
