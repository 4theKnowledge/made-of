import "server-only";
import { Resend } from "resend";
import { isProduction } from "@/lib/runtime";

/**
 * Daily reminder email (T-0431). Styled like the magic-link email in
 * src/lib/email/magic-link.ts: inline styles only (Gmail strips <style>), the app's
 * light palette, Chivo with Helvetica fallback.
 *
 * Content rules (runbook D3/guardrails): the subject never names items;
 * the body shows the day's find list as one PNG and never the recipe path.
 */

/**
 * One game's box in the reminder (T-0482). The email carries one box per
 * daily that's waiting: Combine today, Daily Link later. Build these with
 * the per-game helpers below so each game's copy lives in one place.
 */
export interface DailyGameSection {
  /** Stable key, e.g. "combine". */
  key: string;
  /** Kicker shown at the top of the box, e.g. "Daily Combine". */
  title: string;
  /** One or two sentences about today's puzzle. Never names items. */
  lead: string;
  /** Optional PNG (SVG doesn't render in mail clients). */
  imageUrl?: string;
  imageAlt?: string;
  playUrl: string;
  /** Button label, e.g. "Play Daily Combine". */
  cta: string;
}

export interface DailyReminderContent {
  day: string;
  hoursLeft: number;
  games: DailyGameSection[];
  settingsUrl: string;
  unsubscribeUrl: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function hoursPhrase(h: number): string {
  return h <= 1 ? "under an hour" : `${h} hours`;
}

/** The Combine daily's box. */
export function combineSection(c: {
  coreCount: number;
  bonusCount: number;
  imageUrl: string;
  playUrl: string;
}): DailyGameSection {
  return {
    key: "combine",
    title: "Daily Combine",
    lead: `${c.coreCount} things to make${c.bonusCount ? `, plus ${c.bonusCount} bonus` : ""}. Fewest turns wins.`,
    imageUrl: c.imageUrl,
    imageAlt: `Today's ${c.coreCount} items to find`,
    playUrl: c.playUrl,
    cta: "Play Daily Combine",
  };
}

/** The Link daily's box (T-0477). Start and goal are on the puzzle page
 *  for anyone to see; the route between them never leaves the server. */
export function linkSection(c: {
  start: string;
  goal: string;
  par: number;
  playUrl: string;
}): DailyGameSection {
  const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
  return {
    key: "link",
    title: "Daily Link",
    lead: `${cap(c.start)} to ${c.goal}, one link at a time. Par is ${c.par}. Fewest moves wins.`,
    playUrl: c.playUrl,
    cta: "Play Daily Link",
  };
}

export function renderDailyReminder(c: DailyReminderContent): RenderedEmail {
  if (c.games.length === 0) throw new Error("renderDailyReminder: no games");
  const left = hoursPhrase(c.hoursLeft);
  const many = c.games.length > 1;
  const subject = `${many ? "Today's dailies are waiting" : "Today's daily is waiting"} · ${left} left`;
  const heading = many ? "Today&rsquo;s dailies are waiting." : "Today&rsquo;s daily is waiting.";
  const ends = many ? `Today's puzzles end in ${left}.` : `Today's puzzle ends in ${left}.`;
  const preheader = `${c.games.map((g) => `${g.title}: ${g.lead}`).join(" ")} ${ends}`;

  const bg = "#F2F3EF";
  const surface = "#FFFFFF";
  const ink = "#111417";
  const muted = "#4A4F55";
  const line = "#B9BCB4";
  const display = "'Chivo', 'Helvetica Neue', Arial, system-ui, sans-serif";
  const mono = "'Chivo Mono', ui-monospace, 'SF Mono', Menlo, monospace";

  const box = (g: DailyGameSection, last: boolean) => `
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 ${last ? 0 : 16}px 0;">
                  <tr>
                    <td style="background:${bg};border:1.5px solid ${ink};border-radius:6px;padding:20px 20px 22px 20px;">
                      <a href="${esc(g.playUrl)}" style="display:block;text-decoration:none;font-family:${mono};font-size:12px;letter-spacing:0.09em;text-transform:uppercase;color:${ink};font-weight:600;margin:0 0 8px 0;">${esc(g.title)} &rarr;</a>
                      <p style="margin:0 0 16px 0;font-family:${display};font-size:15px;line-height:1.5;color:${ink};">${esc(g.lead)}</p>${
                        g.imageUrl
                          ? `
                      <a href="${esc(g.playUrl)}" style="display:block;text-decoration:none;margin:0 0 18px 0;">
                        <img src="${esc(g.imageUrl)}" width="440" alt="${esc(g.imageAlt ?? g.title)}" style="display:block;width:100%;max-width:440px;height:auto;border:1px solid ${line};font-family:${display};font-size:14px;color:${muted};" />
                      </a>`
                          : ""
                      }
                      <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                        <tr>
                          <td style="background:${ink};border:1.5px solid ${ink};border-radius:4px;">
                            <a href="${esc(g.playUrl)}" style="display:inline-block;padding:12px 22px;font-family:${display};font-weight:600;font-size:15px;color:${bg};text-decoration:none;">${esc(g.cta)}</a>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>`;

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <meta name="supported-color-schemes" content="light" />
    <title>${esc(subject)}</title>
    <link href="https://fonts.googleapis.com/css2?family=Chivo:wght@400;600;800&family=Chivo+Mono:wght@400;600&display=swap" rel="stylesheet" />
  </head>
  <body style="margin:0;padding:0;background:${bg};color:${ink};font-family:${display};-webkit-font-smoothing:antialiased;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(preheader)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${bg};">
      <tr>
        <td align="center" style="padding:40px 16px;">
          <table role="presentation" width="540" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:540px;">
            <tr>
              <td style="padding:0 4px 20px 4px;">
                <div style="font-family:${display};font-weight:800;font-size:30px;letter-spacing:-0.02em;line-height:1;color:${ink};">Made Of</div>
                <div style="font-family:${mono};font-size:12px;color:${muted};letter-spacing:0.04em;margin-top:6px;">Discover what the universe is made of.</div>
              </td>
            </tr>
            <tr>
              <td style="background:${surface};border:1px solid ${line};padding:32px 28px;">
                <div style="font-family:${mono};font-size:11px;letter-spacing:0.09em;text-transform:uppercase;color:${muted};margin-bottom:14px;">Dailies &middot; ${esc(c.day)}</div>
                <h1 style="margin:0 0 8px 0;font-family:${display};font-weight:800;font-size:26px;letter-spacing:-0.025em;line-height:1.1;color:${ink};">${heading}</h1>
                <p style="margin:0 0 22px 0;font-family:${display};font-size:15px;line-height:1.5;color:${muted};">${esc(ends)}</p>${c.games
                  .map((g, i) => box(g, i === c.games.length - 1))
                  .join("")}
              </td>
            </tr>
            <tr>
              <td style="padding:20px 4px 0 4px;font-family:${display};font-size:12.5px;line-height:1.5;color:${muted};">
                You get this because daily reminders are on for your account, and only on days you haven&rsquo;t opened the daily yet.
                <a href="${esc(c.unsubscribeUrl)}" style="color:${muted};">Unsubscribe</a> &middot;
                <a href="${esc(c.settingsUrl)}" style="color:${muted};">Email settings</a>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 4px 0 4px;font-family:${mono};font-size:11px;letter-spacing:0.06em;color:${muted};">
                MADE OF &middot; <a href="https://madeof.app" style="color:${muted};text-decoration:none;">madeof.app</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    `Made Of · Dailies ${c.day}`,
    "",
    many ? "Today's dailies are waiting." : "Today's daily is waiting.",
    ends,
    ...c.games.flatMap((g) => ["", g.title.toUpperCase(), g.lead, `${g.cta}: ${g.playUrl}`]),
    "",
    "You get this because daily reminders are on for your account, and only on days you haven't opened the daily yet.",
    `Unsubscribe: ${c.unsubscribeUrl}`,
    `Email settings: ${c.settingsUrl}`,
  ].join("\n");

  return { subject, html, text };
}

let resend: Resend | null = null;

export type SendOutcome = { status: "sent" } | { status: "logged" } | { status: "failed"; error: string };

/**
 * Send one reminder. Without RESEND_API_KEY the email is logged in dev
 * and fails in production. In production a missing RESEND_FROM_DAILY fails closed:
 * reminders must not go out from the login address (decision D5).
 */
export async function sendDailyReminder(opts: {
  to: string;
  email: RenderedEmail;
  oneClickUrl: string;
}): Promise<SendOutcome> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    // Never log recipients in production; there, a missing key is a failure.
    if (isProduction()) {
      return { status: "failed", error: "RESEND_API_KEY is not set" };
    }
    console.log(`[notifications] daily reminder for ${opts.to}: ${opts.email.subject}\n${opts.email.text}`);
    return { status: "logged" };
  }
  const from = process.env.RESEND_FROM_DAILY;
  if (!from) return { status: "failed", error: "RESEND_FROM_DAILY is not set" };
  if (!resend) resend = new Resend(key);
  const { error } = await resend.emails.send({
    from,
    to: opts.to,
    subject: opts.email.subject,
    html: opts.email.html,
    text: opts.email.text,
    headers: {
      "List-Unsubscribe": `<${opts.oneClickUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  });
  return error ? { status: "failed", error: error.message } : { status: "sent" };
}
