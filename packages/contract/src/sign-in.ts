/**
 * Email sign-in codes (T-0577): the numbers both sides show and enforce.
 * The server configures Better Auth's emailOTP plugin from these
 * (src/lib/auth.ts) and the email says them (src/lib/email/sign-in-code.ts);
 * the app's sign-in sheet reads them for its copy and its code field.
 *
 * Plain constants, no zod, so the app can import them without the schemas.
 */

/** Digits in a code. */
export const SIGN_IN_CODE_LENGTH = 6;
/** How long a code works, in seconds. */
export const SIGN_IN_CODE_TTL_SEC = 10 * 60;
/** Wrong guesses before a code is spent. */
export const SIGN_IN_CODE_ATTEMPTS = 3;
