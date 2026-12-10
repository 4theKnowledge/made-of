import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins";
import { Resend } from "resend";
import { renderMagicLink } from "./email/magic-link";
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
          // the code, so a missing entry here just means the user didn't
          // arrive with a valid code (the gate was open) or the TTL lapsed
          // — both benign. Any DB error is logged but not thrown; we'd rather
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
      // No cookie cache (T-0510). With it on, a signed `session_data` cookie
      // was trusted for up to its maxAge without a DB read, so a deleted
      // account (or a revoked session, or a demoted admin) kept working on
      // every device holding the cookie. Off, every getSession is one
      // indexed lookup (session.token is unique, joined to its user): sub-ms
      // on the in-region Postgres, ~3 ms per request measured in dev.
      // Better Auth also clears any leftover session_data cookie it sees.
      cookieCache: { enabled: false },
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
          const mail = renderMagicLink(url);
          const { error } = await getResend().emails.send({
            from,
            to: email,
            subject: mail.subject,
            text: mail.text,
            html: mail.html,
          });
          if (error) {
            throw new Error(`Resend error: ${error.message}`);
          }
        },
      }),
    ],
  });
}

export type Session = ReturnType<typeof buildAuth>["$Infer"]["Session"];
