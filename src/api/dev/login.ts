/**
 * POST /api/dev/login: agent-oriented dev login. Framework free, so Next
 * and apps/server serve the same handler (T-0567). Four independent gates;
 * any failure returns 404 to avoid signalling the route exists:
 *   1. NODE_ENV !== "production"
 *   2. DEV_LOGIN_KEY env set (inert-by-default if accidentally deployed)
 *   3. x-origin-lock header absent (prod CF requests always carry it)
 *   4. Authorization: Bearer <DEV_LOGIN_KEY>, compared via timingSafeEqual
 *
 * Separate from /api/dev/sign-in (used by the browser "Dev sign in" button)
 * so parallel agents can each mint their own session without sharing a
 * storage-state file and without breaking the UI button's keyless flow.
 */

import { timingSafeEqual } from "node:crypto";
import { json, text } from "@/api/respond";
import { devMagicSession } from "./magic-session";

function notFound() {
  return text("Not found", 404);
}

function constantTimeEqualsString(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export async function POST(req: Request): Promise<Response> {
  if (process.env.NODE_ENV === "production") return notFound();

  const expectedKey = process.env.DEV_LOGIN_KEY;
  if (!expectedKey) return notFound();

  if (req.headers.get("x-origin-lock")) return notFound();

  const authz = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/.exec(authz);
  if (!match) return notFound();
  if (!constantTimeEqualsString(match[1], expectedKey)) return notFound();

  const { email } = (await req.json().catch(() => ({}))) as { email?: string };
  if (!email) {
    return json({ error: "email required" }, 400);
  }

  const { cookies, error } = await devMagicSession(req, email);
  if (error) return error;

  const res = json({ ok: true, cookies });
  for (const c of cookies) res.headers.append("set-cookie", c);
  return res;
}
