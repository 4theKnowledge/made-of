import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, getRawClient, schema } from "@/db/client";
import { getActiveDaily } from "@/combine/daily-config-db";
import { getDailyPayload } from "@/combine/daily-schedule-db";
import { dayKeyInZone, openDays } from "@/combine/daily-window";
import { captureServer } from "@/lib/analytics/server";
import { defaultEnabled } from "./prefs";
import { hoursLeftToday, reminderDue, type SkipReason } from "./timing";
import { unsubscribeQuery } from "./token";
import { emailAssetBase, siteBase } from "./urls";
import { combineSection, renderDailyReminder, sendDailyReminder } from "./daily-email";

/**
 * Hourly daily-reminder run (T-0432; local days since T-0440). See
 * docs/runbooks/09_12_2026-DAILY_NOTIFICATIONS.md for the rules.
 *
 * Dailies roll over at each player's local midnight, so every player has
 * their own "today": the date in their saved time zone (UTC if none).
 *
 * Who gets one: verified email, reminders on (stored choice or the D1
 * default), in the current audience, 10:00–12:59 in their zone, and for
 * their day: a daily exists, no send logged, and no sign of play (a
 * combine_runs row or a finished progress row).
 *
 * Safety:
 *   - Sends only when DAILY_REMINDER_EMAIL_ENABLED=1; otherwise it's a
 *     dry run that reports who would get one.
 *   - DAILY_REMINDER_AUDIENCE=all widens from admins (default) to everyone.
 *   - A session advisory lock keeps two runs from overlapping, and the
 *     unique send-log row (inserted before sending) means a player can
 *     never get two reminders for one day even if the lock were bypassed.
 */

const KIND = "daily_reminder";
const CHANNEL = "email";
const LOCK_KEY = 718_202_612;
/** Resend's default limit is 2 requests/second. */
const SEND_GAP_MS = 600;

export interface ReminderRunResult {
  /** Day keys open right now; each player's day is one of these. */
  days: string[];
  mode: "send" | "dry_run";
  audience: "admins" | "all";
  skipped?: "daily_disabled" | "no_daily" | "no_unsubscribe_secret" | "locked";
  candidates: number;
  due: number;
  notDue: Partial<Record<SkipReason | "played" | "no_daily", number>>;
  sent: number;
  logged: number;
  failed: number;
  alreadySent: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runDailyReminders(opts: { now?: Date; dryRun?: boolean } = {}): Promise<ReminderRunResult> {
  const now = opts.now ?? new Date();
  const days = openDays(now);
  const sending = !opts.dryRun && process.env.DAILY_REMINDER_EMAIL_ENABLED === "1";
  const audience = process.env.DAILY_REMINDER_AUDIENCE === "all" ? "all" : "admins";
  const result: ReminderRunResult = {
    days,
    mode: sending ? "send" : "dry_run",
    audience,
    candidates: 0,
    due: 0,
    notDue: {},
    sent: 0,
    logged: 0,
    failed: 0,
    alreadySent: 0,
  };

  if (process.env.COMBINE_DAILY_ENABLED === "0") return { ...result, skipped: "daily_disabled" };
  const active = await getActiveDaily();
  if (!active) return { ...result, skipped: "no_daily" };
  if (sending && !unsubscribeQuery("probe", KIND, CHANNEL)) {
    return { ...result, skipped: "no_unsubscribe_secret" };
  }

  const conn = await getRawClient().reserve();
  try {
    const [{ locked }] = await conn<{ locked: boolean }[]>`select pg_try_advisory_lock(${LOCK_KEY}) as locked`;
    if (!locked) return { ...result, skipped: "locked" };
    try {
      return await runLocked({ now, days, sending, audience, themeCode: active.themeCode, result });
    } finally {
      await conn`select pg_advisory_unlock(${LOCK_KEY})`;
    }
  } finally {
    conn.release();
  }
}

async function runLocked(ctx: {
  now: Date;
  days: string[];
  sending: boolean;
  audience: "admins" | "all";
  themeCode: string;
  result: ReminderRunResult;
}): Promise<ReminderRunResult> {
  const { now, days, sending, audience, themeCode, result } = ctx;
  const db = getDb();
  const u = schema.authUser;
  const p = schema.notificationPrefs;
  const s = schema.notificationSends;
  const r = schema.combineRuns;
  const pr = schema.progress;

  const enabledByDefault = defaultEnabled(KIND, CHANNEL);
  const candidates = await db
    .select({ id: u.id, email: u.email, timezone: u.timezone })
    .from(u)
    .leftJoin(p, and(eq(p.userId, u.id), eq(p.kind, KIND), eq(p.channel, CHANNEL)))
    .where(
      and(
        eq(u.emailVerified, true),
        sql`coalesce(${p.enabled}, ${enabledByDefault}) = true`,
        audience === "admins" ? eq(u.role, "admin") : undefined,
      ),
    );
  result.candidates = candidates.length;
  if (candidates.length === 0) return result;

  const bump = (k: keyof ReminderRunResult["notDue"]) => {
    result.notDue[k] = (result.notDue[k] ?? 0) + 1;
  };

  // Each player's own day, then the time-of-day rule.
  const inWindow = candidates
    .map((c) => ({ ...c, day: dayKeyInZone(now, c.timezone) }))
    .filter((c) => {
      const d = reminderDue({ now, timeZone: c.timezone });
      if (!d.due) bump(d.reason);
      return d.due;
    });
  if (inWindow.length === 0) return result;

  // Sends, runs and finishes for these players on any open day, matched to
  // each player's own day below.
  const ids = inWindow.map((c) => c.id);
  const [sentRows, runRows, doneRows] = await Promise.all([
    db
      .select({ userId: s.userId, day: s.dayKey })
      .from(s)
      .where(and(inArray(s.userId, ids), eq(s.kind, KIND), eq(s.channel, CHANNEL), inArray(s.dayKey, days))),
    db
      .select({ userId: r.ownerId, day: r.dailyKey })
      .from(r)
      .where(and(eq(r.ownerKind, "user"), inArray(r.ownerId, ids), eq(r.mode, "daily"), inArray(r.dailyKey, days))),
    db
      .select({ userId: pr.userId, day: sql<string>`${pr.result}->>'daily'` })
      .from(pr)
      .where(
        and(
          inArray(pr.userId, ids),
          eq(pr.kind, "combine"),
          inArray(sql`${pr.result}->>'daily'`, days),
        ),
      ),
  ]);
  const key = (userId: string | null, day: string | null) => `${userId}|${day}`;
  const sent = new Set(sentRows.map((x) => key(x.userId, x.day)));
  const played = new Set([...runRows, ...doneRows].map((x) => key(x.userId, x.day)));

  const payloads = new Map<string, { manifest: string[]; bonus?: string[] } | null>();
  for (const day of new Set(inWindow.map((c) => c.day))) {
    payloads.set(day, await getDailyPayload(themeCode, day));
  }

  const due = inWindow.filter((c) => {
    if (sent.has(key(c.id, c.day))) {
      result.alreadySent++;
      return false;
    }
    if (played.has(key(c.id, c.day))) {
      bump("played");
      return false;
    }
    const payload = payloads.get(c.day);
    if (!payload || payload.manifest.length === 0) {
      bump("no_daily");
      return false;
    }
    return true;
  });
  result.due = due.length;
  if (!sending || due.length === 0) return result;

  const base = siteBase();
  for (const c of due) {
    const q = unsubscribeQuery(c.id, KIND, CHANNEL);
    if (!q) break;
    const payload = payloads.get(c.day)!;
    const inserted = await db
      .insert(s)
      .values({ userId: c.id, kind: KIND, channel: CHANNEL, dayKey: c.day })
      .onConflictDoNothing()
      .returning({ id: s.id });
    if (inserted.length === 0) {
      result.alreadySent++;
      continue;
    }
    const email = renderDailyReminder({
      day: c.day,
      hoursLeft: hoursLeftToday(now, c.timezone),
      games: [
        combineSection({
          coreCount: payload.manifest.length,
          bonusCount: payload.bonus?.length ?? 0,
          imageUrl: `${emailAssetBase()}/combine/daily-card/${c.day}.png`,
          playUrl: `${base}/combine?m=daily&src=email`,
        }),
      ],
      settingsUrl: `${base}/account#notifications`,
      unsubscribeUrl: `${base}/notifications/unsubscribe?${q}`,
    });
    const out = await sendDailyReminder({
      to: c.email,
      email,
      oneClickUrl: `${base}/api/notifications/unsubscribe?${q}`,
    });
    await db
      .update(s)
      .set({ status: out.status, error: out.status === "failed" ? out.error.slice(0, 500) : null })
      .where(eq(s.id, inserted[0].id));
    if (out.status === "failed") {
      result.failed++;
      console.warn(`[notifications] daily reminder failed for user ${c.id}: ${out.error}`);
    } else {
      if (out.status === "sent") result.sent++;
      else result.logged++;
      captureServer({ distinctId: c.id, event: "notification_sent", properties: { kind: KIND, channel: CHANNEL } });
    }
    await sleep(SEND_GAP_MS);
  }
  return result;
}
