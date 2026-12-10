/**
 * The Better Auth session for a request, from its headers alone. Framework
 * free: no `next/headers`, so apps/server can read sessions too (runbook
 * Phase 2c, T-0548). src/lib/session.ts wraps this with Next's request
 * context for Server Components and the route handlers still on Next.
 */

import { getAuth } from "./auth";

export async function getSessionFor(headers: Headers) {
  return getAuth().api.getSession({ headers });
}

/** The signed-in user's id, or null when there's no (valid) session. */
export async function sessionUserId(headers: Headers): Promise<string | null> {
  return (await getSessionFor(headers))?.user?.id ?? null;
}
