/**
 * The four fail-closed gates of the agent dev routes (/api/dev/login,
 * /api/dev/users). Any failure means the route answers 404, so it never
 * signals that it exists:
 *   1. NODE_ENV !== "production"
 *   2. DEV_LOGIN_KEY env set (inert-by-default if accidentally deployed)
 *   3. x-origin-lock header absent (prod CF requests always carry it)
 *   4. Authorization: Bearer <DEV_LOGIN_KEY>, compared via timingSafeEqual
 */

import { timingSafeEqual } from "node:crypto";
import { isProduction } from "@/lib/runtime";

function constantTimeEqualsString(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function devLoginGatesPass(req: Request): boolean {
  if (isProduction()) return false;
  const expectedKey = process.env.DEV_LOGIN_KEY;
  if (!expectedKey) return false;
  if (req.headers.get("x-origin-lock")) return false;
  const match = /^Bearer\s+(.+)$/.exec(req.headers.get("authorization") ?? "");
  if (!match) return false;
  return constantTimeEqualsString(match[1], expectedKey);
}
