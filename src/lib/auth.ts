import { expo } from "@better-auth/expo";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { anonymous, emailOTP, magicLink } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { Resend } from "resend";
import {
  renderSignInCode,
  SIGN_IN_CODE_ATTEMPTS,
  SIGN_IN_CODE_LENGTH,
  SIGN_IN_CODE_TTL_SEC,
} from "./email/sign-in-code";
import { getDb, schema } from "@/db/client";
import { limiters, visitorKey } from "@/api/rate-limit";
import { mergeAnonymousAccount } from "./account-merge";
import { ANON_COOKIE_NAME, readAnonIdFrom } from "./anon-cookie";
import { anonAccountsEnabled, isAnonymousUser } from "./anon-accounts";
import { AUTH_IP_ADDRESS_HEADERS } from "./auth-ip";
import { AUTH_RATE_LIMIT } from "./auth-rate-limit";
import { suggestAvailableHandle } from "./handle";
import { randomHandleCandidate } from "./handle-words";
import { redeemInvite } from "./invites";
import { isReviewEmail, reviewCodeFor } from "./review-login";
import { isProduction } from "@/lib/runtime";

// Construct the Better Auth instance lazily so that `next build` (which
// evaluates route modules without DATABASE_URL / RESEND_API_KEY) doesn't
// trip over getDb() or new Resend() at module load. Callers must invoke
// getAuth() at request time, not at import time.
let _auth: ReturnType<typeof buildAuth> | null = null;
export function getAuth() {
  if (!_auth) _auth = buildAuth();
  return _auth;
}

// Dev-only, the same for sign-in codes (T-0577): sendVerificationOTP logs
// the code and keeps it here instead of mailing it, so /api/sign-in/request
// can hand it to tests (dev hooks only) and agents can sign in by code.
export const devSignInCodes = new Map<string, string>();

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

function hasPendingInvite(email: string): boolean {
  const entry = pendingInvites.get(email.trim().toLowerCase());
  return !!entry && entry.expiresAt >= Date.now();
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
  if (isProduction()) return false;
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
    // The native app's origins (T-0577): its URL scheme in builds; the
    // @better-auth/expo plugin adds Expo Go's exp:// in development. Through
    // the dev proxy the app speaks as the API's own origin instead.
    trustedOrigins: ["madeof://"],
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
            // An anonymous account (T-0577) is made before anyone has
            // confirmed their age or chosen to appear anywhere: no consent
            // stamp, no handle (anonymous players never show on public
            // boards, and they'd use up the handle space). Both arrive with
            // the real account they sign in to.
            if (isAnonymousUser(user)) return { data: user };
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
    hooks: {
      // New anonymous accounts are rate-limited per client IP (T-0577).
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/anonymous") return;
        const verdict = limiters.anonAccounts.take(visitorKey({ headers: ctx.headers ?? new Headers() }));
        if (!verdict.ok) {
          throw new APIError("TOO_MANY_REQUESTS", {
            message: "Too many new players from this network. Try again later.",
          });
        }
      }),
      // A guest from before anonymous accounts (`madeof_anon`, T-0175) gets
      // their account on first contact: the runs their cookie owns move to
      // it and the cookie is cleared, so the cookie path can retire.
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/anonymous") return;
        const userId = ctx.context.newSession?.user.id;
        const anonId = ctx.headers ? readAnonIdFrom(ctx.headers) : null;
        if (!userId || !anonId) return;
        const { mergeAnonRuns } = await import("@/combine/run-merge");
        await mergeAnonRuns(anonId, userId);
        ctx.setCookie(ANON_COOKIE_NAME, "", {
          path: "/",
          maxAge: 0,
          httpOnly: true,
          sameSite: "lax",
          secure: isProduction(),
        });
      }),
    },
    // get-session is exempt: the stealth gate asks it on every request (T-0714).
    rateLimit: AUTH_RATE_LIMIT,
    advanced: {
      cookiePrefix: "madeof",
      ipAddress: { ipAddressHeaders: AUTH_IP_ADDRESS_HEADERS },
      useSecureCookies: isProduction(),
      defaultCookieAttributes: {
        sameSite: "lax",
        secure: isProduction(),
        httpOnly: true,
      },
    },
    plugins: [
      // Native sessions (T-0577): the app keeps its session cookie in the
      // secure store and sends it by hand; this trusts its expo-origin.
      expo(),
      // The 6-digit email code: the app's sign-in, everyone's fallback and
      // recovery path (runbook 5a). Requested through /api/sign-in/request
      // (the invite gate), verified at /api/auth/sign-in/email-otp.
      emailOTP({
        otpLength: SIGN_IN_CODE_LENGTH,
        expiresIn: SIGN_IN_CODE_TTL_SEC,
        allowedAttempts: SIGN_IN_CODE_ATTEMPTS,
        storeOTP: "hashed",
        // The App Review login (T-0609): the review address gets its fixed
        // code; everyone else a random one (undefined falls back to it).
        generateOTP: ({ email, type }) => reviewCodeFor(email, type),
        sendVerificationOTP: async ({ email, otp, type }) => {
          // Only sign-in codes are used; the plugin's other kinds (email
          // verification, password reset, change email) send nothing.
          if (type !== "sign-in") return;
          // The invite gate, for callers that skip /api/sign-in/request: a
          // brand-new address needs the invite that route stashed.
          if (invitesRequired() && !hasPendingInvite(email) && !isReviewEmail(email)) {
            const [existing] = await getDb()
              .select({ id: schema.authUser.id })
              .from(schema.authUser)
              .where(eq(schema.authUser.email, email))
              .limit(1);
            if (!existing) {
              // Better Auth stored the code before calling us: drop it, so
              // a refused address holds no live code at all.
              await getDb()
                .delete(schema.authVerification)
                .where(eq(schema.authVerification.identifier, `sign-in-otp-${email.toLowerCase()}`));
              throw new APIError("BAD_REQUEST", { message: "An invite code is required to sign up." });
            }
          }
          if (!isProduction()) {
            devSignInCodes.set(email, otp);
            console.log(`[auth] sign-in code for ${email}: ${otp}`);
            return;
          }
          // The review address's code is fixed and known to App Review, so
          // there's nothing to send (and its inbox may not exist).
          if (isReviewEmail(email)) return;
          if (!process.env.RESEND_API_KEY) {
            // Fail closed, as the magic link does: never log a code in production.
            console.error("[auth] RESEND_API_KEY is not set; refusing to send a sign-in code");
            throw new Error("Sign-in code email is not configured");
          }
          const mail = renderSignInCode(otp);
          const { error } = await getResend().emails.send({
            from,
            to: email,
            subject: mail.subject,
            text: mail.text,
            html: mail.html,
          });
          if (error) throw new Error(`Resend error: ${error.message}`);
        },
      }),
      // Anonymous accounts (T-0577), only while ANON_ACCOUNTS_ENABLED=1
      // (src/lib/anon-accounts.ts). Signing in from one moves its data to
      // the account signed in to, then the plugin deletes it.
      ...(anonAccountsEnabled()
        ? [
            anonymous({
              onLinkAccount: async ({ anonymousUser, newUser }) => {
                // Throwing here stops the plugin deleting the anonymous
                // account, so a failed merge loses nothing; the player can
                // sign in again to retry.
                const moved = await mergeAnonymousAccount(anonymousUser.user.id, newUser.user.id);
                console.log(
                  `[auth] merged anonymous account into ${newUser.user.id}: ${moved.runsMoved} runs, ${moved.discoveries} discoveries, ${moved.progress} results`,
                );
              },
            }),
          ]
        : []),
      // Magic links retired (T-0577): sign-in is by email code. The plugin
      // stays only so links already in inboxes still verify (they live 15
      // minutes; stragglers get a clear refusal). New links are never sent.
      // TODO(2026-12-18): remove magicLink (here and its import) and
      // src/lib/email/magic-link.ts, after moving EMAIL_STYLE and
      // signInEmailShell into src/lib/email/sign-in-code.ts.
      magicLink({
        expiresIn: 60 * 15,
        sendMagicLink: async () => {
          throw new APIError("BAD_REQUEST", { message: "Sign-in links have retired. Ask for a sign-in code instead." });
        },
      }),
    ],
  });
}

export type Session = ReturnType<typeof buildAuth>["$Infer"]["Session"];
