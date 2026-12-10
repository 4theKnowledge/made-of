/**
 * Dev-only sign-in by magic link without the email round-trip, shared by
 * /api/dev/login and /api/dev/sign-in. Outside production Better Auth's
 * sendMagicLink captures the URL in `devMagicLinks` (src/lib/auth.ts)
 * instead of mailing it; this follows it through Better Auth's real verify
 * endpoint, which creates the user (on first sign-in) and the session and
 * answers with its Set-Cookie headers.
 *
 * The verify request goes to Better Auth's handler in process (T-0567). It
 * used to be a fetch to the link's own URL, which is BETTER_AUTH_URL: the
 * same handler, but that host isn't reachable from apps/server's container.
 * The cookies are the same either way.
 */

import { eq } from "drizzle-orm";
import { json } from "@/api/respond";
import { getDb, schema } from "@/db/client";
import { devMagicLinks, getAuth, isDevAdminEmail } from "@/lib/auth";

/** The session cookies for `email`, or the error Response to send. */
export async function devMagicSession(
  req: Request,
  email: string,
): Promise<{ cookies: string[]; error: null } | { cookies: null; error: Response }> {
  const auth = getAuth();
  await auth.api.signInMagicLink({
    body: { email, callbackURL: "/account" },
    headers: req.headers,
  });

  const url = devMagicLinks.get(email);
  devMagicLinks.delete(email);
  if (!url) {
    return {
      cookies: null,
      error: json({ error: "magic link was not captured — is NODE_ENV=production?" }, 500),
    };
  }

  // Hit the real verify endpoint so Better Auth creates the session and
  // issues Set-Cookie. We don't want its 302 redirect — just the cookies.
  const verifyRes = await auth.handler(
    new Request(url, {
      method: "GET",
      headers: {
        // Better Auth's originCheck inspects these. Forward them from the
        // incoming request so the check passes against our own origin.
        origin: req.headers.get("origin") ?? "",
        referer: req.headers.get("referer") ?? "",
        cookie: req.headers.get("cookie") ?? "",
      },
    }),
  );

  // The user-create hook promotes new dev-admin users at sign-up. For
  // pre-existing users (role already defaulted to "user"), promote here.
  if (isDevAdminEmail(email)) {
    await getDb().update(schema.authUser).set({ role: "admin" }).where(eq(schema.authUser.email, email));
  }

  return { cookies: verifyRes.headers.getSetCookie(), error: null };
}
