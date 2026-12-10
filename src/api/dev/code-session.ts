/**
 * Dev-only sign-in without the email round-trip, shared by /api/dev/login
 * and /api/dev/sign-in. Mints a sign-in code with Better Auth's server-only
 * `createVerificationOTP` (nothing is mailed) and spends it on Better Auth's
 * real verify endpoint, which creates the user on first sign-in (the same
 * create hook: handle, age stamp, dev-admin role) and the session, and
 * answers with its Set-Cookie headers. A guest's anonymous account merges
 * into it exactly as on a real sign-in (T-0577).
 *
 * Replaced the magic-link version when magic links retired (T-0577). The
 * verify request goes to Better Auth's handler in process (T-0567), so it
 * works from apps/server's container too.
 */

import { eq } from "drizzle-orm";
import { json } from "@/api/respond";
import { getDb, schema } from "@/db/client";
import { getAuth, isDevAdminEmail } from "@/lib/auth";

/** The session cookies for `email`, or the error Response to send. */
export async function devCodeSession(
  req: Request,
  email: string,
): Promise<{ cookies: string[]; error: null } | { cookies: null; error: Response }> {
  const auth = getAuth();
  const address = email.trim().toLowerCase();
  const otp = await auth.api.createVerificationOTP({ body: { email: address, type: "sign-in" } });

  const base = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const verifyRes = await auth.handler(
    new Request(`${base}/api/auth/sign-in/email-otp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        // Better Auth's origin check: speak as our own origin. The cookie
        // carries a guest's anonymous session, if any, so it merges.
        origin: base,
        cookie: req.headers.get("cookie") ?? "",
      },
      body: JSON.stringify({ email: address, otp }),
    }),
  );
  if (!verifyRes.ok) {
    return { cookies: null, error: json({ error: `dev sign-in failed: ${verifyRes.status}` }, 500) };
  }

  // The user-create hook promotes new dev-admin users at sign-up. For
  // pre-existing users (role already defaulted to "user"), promote here.
  if (isDevAdminEmail(address)) {
    await getDb().update(schema.authUser).set({ role: "admin" }).where(eq(schema.authUser.email, address));
  }

  return { cookies: verifyRes.headers.getSetCookie(), error: null };
}
