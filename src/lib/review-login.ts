/**
 * The App Review login (T-0609). App Review (and Beta App Review for
 * external TestFlight testers) can't receive the emailed sign-in code, so
 * one review address signs in with a fixed code instead. Both live in the
 * server's env, never in the repo:
 *
 *   REVIEW_LOGIN_EMAIL  the review account's address
 *   REVIEW_LOGIN_CODE   its code: exactly SIGN_IN_CODE_LENGTH digits
 *
 * Off unless both are set and valid. The fixed code goes through Better
 * Auth like any other (stored hashed, same expiry and attempt limit, same
 * per-address and per-IP request limits); only the email is skipped. The
 * account is a normal player: the admin gate refuses it whatever its role.
 * Unset the vars between reviews.
 */

import { SIGN_IN_CODE_LENGTH } from "@made-of/contract/sign-in";

export type ReviewLogin = { email: string; code: string };

const CODE = new RegExp(`^\\d{${SIGN_IN_CODE_LENGTH}}$`);

/** The configured review login, or null when it's off (or misconfigured). */
export function reviewLogin(env: NodeJS.ProcessEnv = process.env): ReviewLogin | null {
  const email = env.REVIEW_LOGIN_EMAIL?.trim().toLowerCase();
  const code = env.REVIEW_LOGIN_CODE?.trim();
  if (!email || !code) return null;
  if (!email.includes("@") || !CODE.test(code)) return null;
  return { email, code };
}

/** True when `email` is the configured review address. */
export function isReviewEmail(email: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const login = reviewLogin(env);
  return !!login && !!email && email.trim().toLowerCase() === login.email;
}

/** The fixed code for a sign-in request from the review address, else undefined (a random code). */
export function reviewCodeFor(
  email: string,
  type: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (type !== "sign-in") return undefined;
  const login = reviewLogin(env);
  return login && email.trim().toLowerCase() === login.email ? login.code : undefined;
}
