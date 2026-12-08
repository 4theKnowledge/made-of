import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins";
import { Resend } from "resend";
import { getDb, schema } from "@/db/client";
import { AUTH_IP_ADDRESS_HEADERS } from "./auth-ip";
import { suggestAvailableHandle } from "./handle";
import { randomHandleCandidate } from "./handle-words";
import { redeemInvite } from "./invites";

// Construct the Better Auth instance lazily so that `next build` (which
// evaluates route modules without DATABASE_URL / RESEND_API_KEY) doesn't
// trip over getDb() or new Resend() at module load. Callers must invoke
// getAuth() at request time, not at import time.
let _auth: ReturnType<typeof buildAuth> | null = null;
export function getAuth() {
  if (!_auth) _auth = buildAuth();
  return _auth;
}

// Dev-only: /api/dev/sign-in captures the magic-link URL here so it can
// follow the real verify flow without an email round-trip. Never populated
// in production (sendMagicLink only writes when NODE_ENV !== "production").
export const devMagicLinks = new Map<string, string>();

// Pending invite codes: email → code to redeem when the user actually
// signs up. Written by /api/sign-in/request after a successful invite
// check; drained by the user-create hook below. In-memory because the
// deployment is single-instance (see CLAUDE.md). If we scale out, back
// this with a short-lived DB table or Postgres LISTEN/NOTIFY. Entries
// expire after 30 minutes — longer than the 15-minute magic link, with
// slack for clock drift.
const pendingInvites = new Map<string, { code: string; expiresAt: number }>();
const INVITE_TTL_MS = 30 * 60 * 1000;

export function stashPendingInvite(email: string, code: string): void {
  const key = email.trim().toLowerCase();
  pendingInvites.set(key, { code, expiresAt: Date.now() + INVITE_TTL_MS });
}

function takePendingInvite(email: string): string | null {
  const key = email.trim().toLowerCase();
  const entry = pendingInvites.get(key);
  if (!entry) return null;
  pendingInvites.delete(key);
  if (entry.expiresAt < Date.now()) return null;
  return entry.code;
}

// Pending anon id for Combine-run merge (T-0175). Same shape + lifecycle
// as pendingInvites: stashed by /api/sign-in/request when the requester
// has a `madeof_anon` cookie, drained by the user-create hook below so
// any in-flight Combine runs follow the player into their user id.
const pendingAnonMerges = new Map<string, { anonId: string; expiresAt: number }>();

export function stashPendingAnonMerge(email: string, anonId: string): void {
  const key = email.trim().toLowerCase();
  pendingAnonMerges.set(key, {
    anonId,
    expiresAt: Date.now() + INVITE_TTL_MS,
  });
}

function takePendingAnonMerge(email: string): string | null {
  const key = email.trim().toLowerCase();
  const entry = pendingAnonMerges.get(key);
  if (!entry) return null;
  pendingAnonMerges.delete(key);
  if (entry.expiresAt < Date.now()) return null;
  return entry.anonId;
}

// Invite gate: when true, new users must present a valid invite code at
// sign-in. Returning users (already in `authUser`) are never gated. Flip
// off by unsetting the env var.
export function invitesRequired(): boolean {
  return process.env.INVITES_REQUIRED === "1";
}

// Dev-only admin allowlist. Comma-separated emails in DEV_ADMIN_EMAILS get
// `role = "admin"` on sign-in. In production this always returns false.
export function isDevAdminEmail(email: string): boolean {
  if (process.env.NODE_ENV === "production") return false;
  const raw = process.env.DEV_ADMIN_EMAILS;
  if (!raw) return false;
  const needle = email.trim().toLowerCase();
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(needle);
}

function buildAuth() {
  const from = process.env.RESEND_FROM ?? "Made Of <login@madeof.app>";
  // Resend's constructor throws on an empty key, so defer creation until
  // we actually need to send. The build-time prerender never calls this.
  let resend: Resend | null = null;
  const getResend = () => {
    if (!resend) resend = new Resend(process.env.RESEND_API_KEY);
    return resend;
  };

  return betterAuth({
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: {
        user: schema.authUser,
        session: schema.authSession,
        account: schema.authAccount,
        verification: schema.authVerification,
      },
    }),
    baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
    secret: process.env.BETTER_AUTH_SECRET,
    emailAndPassword: { enabled: false },
    user: {
      additionalFields: {
        tier: { type: "string", defaultValue: "free", input: false },
        role: { type: "string", defaultValue: "user", input: false },
        ageConfirmedAt: { type: "date", required: false, input: false },
        handle: { type: "string", required: false, input: false },
        handleLockedAt: { type: "date", required: false, input: false },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // Stamp ageConfirmedAt on first sign-in. The sign-in form gates the
          // magic-link request on a 13+ (16+ EU) checkbox, so by the time
          // this hook fires the user has already confirmed. We record the
          // moment of consent in the DB for audit purposes.
          //
          // Also auto-assign a random adjective-noun handle. It stays
          // unlocked (handleLockedAt null) so the user can reroll from
          // /account until they confirm. If every attempt collides (effectively
          // never — ~14k combos), fall back to a bare candidate; the unique
          // index will reject it and the user will see an error on first load.
          before: async (user) => {
            const suggested =
              (await suggestAvailableHandle()) ?? randomHandleCandidate();
            const role = isDevAdminEmail(user.email) ? "admin" : undefined;
            return {
              data: {
                ...user,
                ageConfirmedAt: new Date(),
                handle: suggested,
                ...(role ? { role } : {}),
              },
            };
          },
          // On first sign-in, redeem the pending invite code stashed by
          // /api/sign-in/request. The request endpoint already validated
          // the code, so a missing entry here just means the user wasn't
          // gated (invitesRequired() was false) or the TTL lapsed — both
          // benign. Any DB error is logged but not thrown; we'd rather
          // under-count a redemption than block a legitimate sign-up.
          after: async (user) => {
            const code = takePendingInvite(user.email);
            if (code) {
              try {
                await redeemInvite(code, user.id);
              } catch (err) {
                console.error(
                  `[auth] redeemInvite failed for ${user.email}:`,
                  err,
                );
              }
            }
            // Carry in-flight Combine runs across the sign-in boundary.
            // Missing anon id = user signed in without ever playing as a
            // guest, which is fine.
            const anonId = takePendingAnonMerge(user.email);
            if (anonId) {
              try {
                const { mergeAnonRuns } = await import("@/combine/run-merge");
                await mergeAnonRuns(anonId, user.id);
              } catch (err) {
                console.error(
                  `[auth] mergeAnonRuns failed for ${user.email}:`,
                  err,
                );
              }
            }
          },
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: true, maxAge: 60 * 5 },
    },
    advanced: {
      cookiePrefix: "madeof",
      ipAddress: { ipAddressHeaders: AUTH_IP_ADDRESS_HEADERS },
      useSecureCookies: process.env.NODE_ENV === "production",
      defaultCookieAttributes: {
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        httpOnly: true,
      },
    },
    plugins: [
      magicLink({
        expiresIn: 60 * 15,
        sendMagicLink: async ({ email, url }) => {
          if (process.env.NODE_ENV !== "production") {
            devMagicLinks.set(email, url);
            console.log(`[auth] magic link for ${email}: ${url}`);
            return;
          }
          if (!process.env.RESEND_API_KEY) {
            // Fail closed: the URL is a one-time credential, so never log it
            // in production. The sign-in POST errors instead.
            console.error("[auth] RESEND_API_KEY is not set; refusing to send magic link");
            throw new Error("Magic-link email is not configured");
          }
          const { error } = await getResend().emails.send({
            from,
            to: email,
            subject: "Your Made Of sign-in link",
            text: [
              "Made Of — Everything is made of something.",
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
          });
          if (error) {
            throw new Error(`Resend error: ${error.message}`);
          }
        },
      }),
    ],
  });
}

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
  const bg = "#F2F3EF";
  const surface = "#FFFFFF";
  const ink = "#111417";
  const muted = "#4A4F55";
  const line = "#B9BCB4";
  const accent = "#2B3FB5";
  // Humans are tier N (natural), living kind. Pastel green tile + ink border
  // matches the app's chip for the "humans" item.
  const tileFill = "#B5DDA4";
  const display =
    "'Chivo', 'Helvetica Neue', Arial, system-ui, sans-serif";
  const mono = "'Chivo Mono', ui-monospace, 'SF Mono', Menlo, monospace";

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
    <title>Sign in to Made Of</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Chivo:wght@400;500;700;800&family=Chivo+Mono:wght@400;500&display=swap" rel="stylesheet" />
  </head>
  <body style="margin:0;padding:0;background:${bg};color:${ink};font-family:${display};-webkit-font-smoothing:antialiased;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">Your sign-in link for Made Of. Expires in 15 minutes.</div>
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
                      <div style="font-family:${mono};font-size:12px;color:${muted};letter-spacing:0.04em;margin-top:6px;">Everything is made of something.</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="background:${surface};border:1px solid ${line};padding:36px 32px;">
                <div style="font-family:${mono};font-size:11px;letter-spacing:0.09em;text-transform:uppercase;color:${muted};margin-bottom:14px;">Sign in</div>
                <h1 style="margin:0 0 14px 0;font-family:${display};font-weight:800;font-size:28px;letter-spacing:-0.025em;line-height:1.08;color:${ink};">Here&rsquo;s your sign-in link.</h1>
                <p style="margin:0 0 28px 0;font-family:${display};font-size:15px;line-height:1.5;color:${ink};">Click the button to sign in. The link expires in 15 minutes and can only be used once.</p>
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 28px 0;">
                  <tr>
                    <td style="background:${ink};border:1.5px solid ${ink};border-radius:4px;">
                      <a href="${url}" style="display:inline-block;padding:12px 22px;font-family:${display};font-weight:600;font-size:15px;color:${bg};text-decoration:none;letter-spacing:-0.005em;">Sign in to Made Of</a>
                    </td>
                  </tr>
                </table>
                <div style="font-family:${mono};font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:${muted};margin:0 0 8px 0;">Or paste this link</div>
                <div style="font-family:${mono};font-size:12.5px;color:${accent};word-break:break-all;line-height:1.5;">${url}</div>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 4px 0 4px;font-family:${display};font-size:12.5px;line-height:1.5;color:${muted};">
                Didn&rsquo;t ask for this? You can safely ignore the email &mdash; the link won&rsquo;t do anything until it&rsquo;s clicked.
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

export type Session = ReturnType<typeof buildAuth>["$Infer"]["Session"];
