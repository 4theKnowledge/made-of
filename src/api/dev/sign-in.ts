/**
 * POST /api/dev/sign-in: the browser "Dev sign in" button's keyless dev
 * sign-in; 404 in production. Framework free, so Next and apps/server
 * serve the same handler (T-0567). Agents use /api/dev/login instead.
 */

import { json, text } from "@/api/respond";
import { devCodeSession } from "./code-session";
import { isProduction } from "@/lib/runtime";

export async function POST(req: Request): Promise<Response> {
  if (isProduction()) {
    return text("Not found", 404);
  }

  const { email } = (await req.json().catch(() => ({}))) as { email?: string };
  if (!email) {
    return json({ error: "email required" }, 400);
  }

  const { cookies, error } = await devCodeSession(req, email);
  if (error) return error;

  const res = json({ ok: true });
  for (const c of cookies) res.headers.append("set-cookie", c);
  return res;
}
