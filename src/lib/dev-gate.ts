import { timingSafeEqual } from "node:crypto";
import { isProduction } from "@/lib/runtime";

/**
 * Dev-only test hooks (T-0500). A request may use one only when all four
 * of the /api/dev/login gates pass, so production never honours them:
 *   1. NODE_ENV is not "production"
 *   2. DEV_LOGIN_KEY is set
 *   3. no x-origin-lock header (Cloudflare adds one to every prod request)
 *   4. x-dev-key matches DEV_LOGIN_KEY, compared in constant time
 * Any failure means "no hook": callers carry on as normal, they don't 404.
 */
export function devHooksAllowed(req: Request): boolean {
  if (isProduction()) return false;
  const expected = process.env.DEV_LOGIN_KEY;
  if (!expected) return false;
  if (req.headers.get("x-origin-lock")) return false;
  const given = req.headers.get("x-dev-key");
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * A fixed Combine seed from `x-dev-seed`, for screenshot baselines and
 * tests that need the same board every time. Null unless the dev gates
 * pass and the header is a whole number in the engine's seed range.
 */
export function devSeedOverride(req: Request): number | null {
  const raw = req.headers.get("x-dev-seed");
  if (raw == null || !/^\d{1,10}$/.test(raw)) return null;
  const n = Number(raw);
  if (n < 1 || n > 2 ** 31 - 2) return null;
  return devHooksAllowed(req) ? n : null;
}
