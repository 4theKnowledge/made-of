import "server-only";
import { Resend } from "resend";
import { getActiveDaily } from "@/combine/daily-config-db";
import { getDailyPayload } from "@/combine/daily-schedule-db";
import { dayKeyInZone } from "@made-of/core/combine/daily-window";
import { combineSection, renderDailyReminder, type RenderedEmail } from "@/lib/notifications/daily-email";
import { hoursLeftToday } from "@/lib/notifications/timing";
import { emailAssetBase, siteBase } from "@/lib/notifications/urls";
import { renderMagicLink } from "./magic-link";

/**
 * Test copies of the app's emails for the admin test page (T-0444).
 *
 * Each test uses the real template with harmless content:
 *   - Subject starts with "[Test]".
 *   - The daily reminder shows the real daily for the admin's own day (from
 *     their saved time zone), but its unsubscribe link goes to Account
 *     settings and there is no one-click header, so a test can never
 *     unsubscribe anyone.
 *   - The sign-in email carries a dummy link that signs nobody in.
 * Nothing is written to `notification_sends`.
 */

export const TEST_EMAIL_KINDS = ["daily_reminder", "magic_link"] as const;
export type TestEmailKind = (typeof TEST_EMAIL_KINDS)[number];

export const TEST_EMAIL_LABELS: Record<TestEmailKind, string> = {
  daily_reminder: "Daily reminder",
  magic_link: "Sign-in link",
};

export function isTestEmailKind(v: unknown): v is TestEmailKind {
  return typeof v === "string" && (TEST_EMAIL_KINDS as readonly string[]).includes(v);
}

export class TestEmailError extends Error {}

export async function renderTestEmail(
  kind: TestEmailKind,
  opts: { now?: Date; timeZone: string | null },
): Promise<RenderedEmail> {
  const now = opts.now ?? new Date();
  const base = siteBase();
  const mail = kind === "daily_reminder" ? await dailyReminder(now, opts.timeZone, base) : magicLink(base);
  return { ...mail, subject: `[Test] ${mail.subject}` };
}

async function dailyReminder(now: Date, timeZone: string | null, base: string): Promise<RenderedEmail> {
  const day = dayKeyInZone(now, timeZone);
  const active = await getActiveDaily();
  const payload = active ? await getDailyPayload(active.themeCode, day) : null;
  if (!payload || payload.manifest.length === 0) {
    throw new TestEmailError(`No daily is scheduled for ${day}.`);
  }
  return renderDailyReminder({
    day,
    hoursLeft: hoursLeftToday(now, timeZone),
    games: [
      combineSection({
        coreCount: payload.manifest.length,
        bonusCount: payload.bonus?.length ?? 0,
        imageUrl: `${emailAssetBase()}/combine/daily-card/${day}.png`,
        playUrl: `${base}/combine?m=daily&src=email`,
      }),
    ],
    settingsUrl: `${base}/account#notifications`,
    unsubscribeUrl: `${base}/account#notifications`,
    });
}

function magicLink(base: string): RenderedEmail {
  return renderMagicLink(`${base}/?test-email=sign-in-link-does-nothing`);
}

function fromFor(kind: TestEmailKind): string | undefined {
  return kind === "daily_reminder"
    ? process.env.RESEND_FROM_DAILY
    : (process.env.RESEND_FROM ?? "Made Of <login@madeof.app>");
}

let resend: Resend | null = null;

export type TestSendOutcome = { status: "sent" | "logged" } | { status: "failed"; error: string };

export async function sendTestEmail(kind: TestEmailKind, to: string, mail: RenderedEmail): Promise<TestSendOutcome> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (process.env.NODE_ENV === "production") return { status: "failed", error: "RESEND_API_KEY is not set" };
    console.log(`[email-test] ${kind} for ${to}: ${mail.subject}\n${mail.text}`);
    return { status: "logged" };
  }
  const from = fromFor(kind);
  if (!from) return { status: "failed", error: "RESEND_FROM_DAILY is not set" };
  if (!resend) resend = new Resend(key);
  const { error } = await resend.emails.send({ from, to, subject: mail.subject, html: mail.html, text: mail.text });
  return error ? { status: "failed", error: error.message } : { status: "sent" };
}
