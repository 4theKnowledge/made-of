import { headers } from "next/headers";
import { requireAdminFor } from "./admin-guard";

export { assertInvariants, invariantResponse, isInvariantViolation } from "./admin-guard";

/**
 * Guard for route handlers still on Next, from Next's request context.
 * Returns a Response on failure (401 if not signed in, 403 if signed in
 * without the admin role) so callers can early-return, `null` on success.
 * The admin API itself moved to framework-free handlers that call
 * `requireAdminFor(req)` from ./admin-guard (T-0553); this is the same check.
 *
 * This mirrors the UI gate in /admin/layout.tsx; both are enforced because
 * CLAUDE.md requires server-side entitlement checks, not just UI hiding.
 */
export async function requireAdminApi(): Promise<Response | null> {
  return requireAdminFor({ headers: await headers() });
}
