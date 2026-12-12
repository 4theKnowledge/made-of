/**
 * The sign-in (magic link) email, shared by Better Auth's sender in
 * src/lib/auth.ts and the admin test-email page (T-0444).
 */

import type { RenderedEmail } from "@/lib/notifications/daily-email";

export const MAGIC_LINK_SUBJECT = "Your Made Of sign-in link";

export function renderMagicLink(url: string): RenderedEmail {
  return {
    subject: MAGIC_LINK_SUBJECT,
    text: [
      "Made Of — Discover what the universe is made of.",
      "",
      "Here's your sign-in link. It expires in 15 minutes and can only be used once:",
      "",
      url,
      "",
      "Didn't ask for this? You can ignore the email — the link won't do anything until it's clicked.",
      "",
      "madeof.app",
    ].join("\n"),
    html: magicLinkEmail(url),
  };
}

/** The pieces of a sign-in email the shared shell lays out. */
export interface SignInEmailParts {
  /** <title> and the hidden inbox preview line. */
  title: string;
  preheader: string;
  /** Mono eyebrow, the heading and what goes under it (inline-styled HTML). */
  eyebrow: string;
  heading: string;
  bodyHtml: string;
  /** The muted line under the card. */
  footnote: string;
}

/** The light-theme palette and fonts every sign-in email uses. */
export const EMAIL_STYLE = {
  bg: "#F2F3EF",
  surface: "#FFFFFF",
  ink: "#111417",
  muted: "#4A4F55",
  line: "#B9BCB4",
  accent: "#2B3FB5",
  display: "'Chivo', 'Helvetica Neue', Arial, system-ui, sans-serif",
  mono: "'Chivo Mono', ui-monospace, 'SF Mono', Menlo, monospace",
} as const;

/**
 * Magic-link email. Styled to match the app's "phero" section: Chivo display
 * font (falling back to Helvetica), a mono eyebrow, a thick ink border on the
 * CTA, and the app's light-theme palette from globals.css. Dark-mode is left
 * off intentionally — too many email clients mangle it.
 *
 * All styles are inline because Gmail strips <style>. Chivo is loaded via a
 * <link>, which Gmail does respect; clients that strip it fall back to
 * Helvetica/Arial and the layout still works.
 */
function magicLinkEmail(url: string): string {
  const { bg, ink, accent, display, mono, muted } = EMAIL_STYLE;
  return signInEmailShell({
    title: "Sign in to Made Of",
    preheader: "Your sign-in link for Made Of. Expires in 15 minutes.",
    eyebrow: "Sign in",
    heading: "Here&rsquo;s your sign-in link.",
    bodyHtml: `<p style="margin:0 0 28px 0;font-family:${display};font-size:15px;line-height:1.5;color:${ink};">Click the button to sign in. The link expires in 15 minutes and can only be used once.</p>
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 28px 0;">
                  <tr>
                    <td style="background:${ink};border:1.5px solid ${ink};border-radius:4px;">
                      <a href="${url}" style="display:inline-block;padding:12px 22px;font-family:${display};font-weight:600;font-size:15px;color:${bg};text-decoration:none;letter-spacing:-0.005em;">Sign in to Made Of</a>
                    </td>
                  </tr>
                </table>
                <div style="font-family:${mono};font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:${muted};margin:0 0 8px 0;">Or paste this link</div>
                <div style="font-family:${mono};font-size:12.5px;color:${accent};word-break:break-all;line-height:1.5;">${url}</div>`,
    footnote:
      "Didn&rsquo;t ask for this? You can safely ignore the email &mdash; the link won&rsquo;t do anything until it&rsquo;s clicked.",
  });
}

/**
 * The document around a sign-in email (the magic link here, the email code
 * in ./sign-in-code.ts): masthead with the humans tile, one white card, a
 * footnote and the footer.
 */
export function signInEmailShell(parts: SignInEmailParts): string {
  const { bg, surface, ink, muted, line, display, mono } = EMAIL_STYLE;
  // Humans are tier N (natural), living kind. Pastel green tile + ink border
  // matches the app's chip for the "humans" item.
  const tileFill = "#B5DDA4";
  // Gmail web blocks data: URIs in <img src>, so we host the pictogram as
  // a PNG under /public/email/. The URL must be a public origin reachable
  // by Gmail's image proxy. For local testing without a public URL, the
  // tile falls back to the pastel-fill background + text label.
  const emailAssetBase =
    process.env.EMAIL_ASSET_BASE ?? process.env.BETTER_AUTH_URL ?? "";
  const humansSrc = emailAssetBase
    ? `${emailAssetBase.replace(/\/$/, "")}/email/humans.png`
    : "";

  // The pictogram sits beside the "Made Of" masthead, like a chip in the
  // brand lockup. The PNG itself carries the pastel tile and ink border, so
  // the <td> only needs to size and vertically centre it. The pastel-fill
  // background on the <img> is a graceful fallback if the PNG is blocked.
  const tilePx = 56;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <meta name="supported-color-schemes" content="light" />
    <title>${parts.title}</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Chivo:wght@400;500;700;800&family=Chivo+Mono:wght@400;500&display=swap" rel="stylesheet" />
  </head>
  <body style="margin:0;padding:0;background:${bg};color:${ink};font-family:${display};-webkit-font-smoothing:antialiased;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${parts.preheader}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${bg};">
      <tr>
        <td align="center" style="padding:40px 16px;">
          <table role="presentation" width="540" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:540px;">
            <tr>
              <td style="padding:0 4px 20px 4px;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                  <tr>
                    <td width="${tilePx}" height="${tilePx}" style="width:${tilePx}px;height:${tilePx}px;padding:0;vertical-align:middle;" valign="middle"><img src="${humansSrc}" width="${tilePx}" height="${tilePx}" alt="" style="display:block;width:${tilePx}px;height:${tilePx}px;border:0;outline:none;text-decoration:none;background:${tileFill};border-radius:4px;" /></td>
                    <td style="padding-left:14px;vertical-align:middle;" valign="middle">
                      <div style="font-family:${display};font-weight:800;font-size:30px;letter-spacing:-0.02em;line-height:1;color:${ink};">Made Of</div>
                      <div style="font-family:${mono};font-size:12px;color:${muted};letter-spacing:0.04em;margin-top:6px;">Discover what the universe is made of.</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="background:${surface};border:1px solid ${line};padding:36px 32px;">
                <div style="font-family:${mono};font-size:11px;letter-spacing:0.09em;text-transform:uppercase;color:${muted};margin-bottom:14px;">${parts.eyebrow}</div>
                <h1 style="margin:0 0 14px 0;font-family:${display};font-weight:800;font-size:28px;letter-spacing:-0.025em;line-height:1.08;color:${ink};">${parts.heading}</h1>
                ${parts.bodyHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:20px 4px 0 4px;font-family:${display};font-size:12.5px;line-height:1.5;color:${muted};">
                ${parts.footnote}
              </td>
            </tr>
            <tr>
              <td style="padding:24px 4px 0 4px;border-top:1px solid ${line};margin-top:24px;font-family:${mono};font-size:11px;letter-spacing:0.06em;color:${muted};">
                MADE OF &middot; <a href="https://madeof.app" style="color:${muted};text-decoration:none;">madeof.app</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}
