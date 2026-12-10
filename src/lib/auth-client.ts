"use client";

import { createAuthClient } from "better-auth/react";
import { emailOTPClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({
  // Email codes (T-0577). Magic links have retired: the server still
  // accepts links already sent until the plugin goes (src/lib/auth.ts).
  plugins: [emailOTPClient()],
});

export const { signIn, signOut } = authClient;

/**
 * Better Auth's useSession, with an anonymous account (T-0577, only while
 * ANON_ACCOUNTS_ENABLED=1) reading as signed out, as getSession does for
 * the website's pages: the nav still says "Sign in", and analytics never
 * identify an anonymous account.
 */
export function useSession(): ReturnType<typeof authClient.useSession> {
  const result = authClient.useSession();
  const anonymous = (result.data?.user as { isAnonymous?: unknown } | undefined)?.isAnonymous === true;
  return anonymous ? { ...result, data: null } : result;
}
