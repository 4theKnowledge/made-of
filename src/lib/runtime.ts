/**
 * Whether this process is a deployed one. True when NODE_ENV says
 * production, and also whenever it runs on Railway (Railway sets
 * RAILWAY_ENVIRONMENT_NAME on every service), whatever NODE_ENV says.
 *
 * Every dev-only behaviour keys off this, never off NODE_ENV alone: on
 * 11 Dec 2026 the API service ran on Railway without NODE_ENV=production,
 * which opened the keyless dev sign-in, logged sign-in codes instead of
 * mailing them, skipped the origin lock and the paywall (T-0598). Fail
 * closed: a deploy can't fall back into dev mode by a missing variable.
 */
export function isProduction(): boolean {
  return process.env.NODE_ENV === "production" || !!process.env.RAILWAY_ENVIRONMENT_NAME;
}
