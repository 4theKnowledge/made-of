/**
 * Anonymous accounts (T-0577, runbook section 5a): a real Better Auth user,
 * flagged `isAnonymous`, made silently the first time a player plays, so
 * everything they do saves on the server before they ever sign in.
 *
 * Behind ANON_ACCOUNTS_ENABLED=1 because storing play data for players who
 * haven't signed in is new privacy behaviour (runbook D10): the privacy page
 * has to say so before it's switched on in production. Off (the default),
 * Better Auth has no anonymous plugin, POST /api/auth/sign-in/anonymous is a
 * 404 and guests keep today's signed `madeof_anon` cookie.
 *
 * Framework free: Next and apps/server read the same flag.
 */

export function anonAccountsEnabled(): boolean {
  return process.env.ANON_ACCOUNTS_ENABLED === "1";
}

/** True for a Better Auth user made by the anonymous plugin. Tolerates
 *  users loaded without the plugin's field (flag off): never anonymous. */
export function isAnonymousUser(user: unknown): boolean {
  return (user as { isAnonymous?: unknown } | null | undefined)?.isAnonymous === true;
}
