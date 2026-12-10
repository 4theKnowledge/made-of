/**
 * The admin gate and graph-audit helpers for the admin API, framework free
 * (T-0553, runbook Phase 2c): the role check reads the session from the
 * request's own headers (./request-session), so the same handlers run on
 * Next and on apps/server. src/lib/admin.ts keeps the Next-context
 * `requireAdminApi()` for the routes still on Next, built on this.
 *
 * Hard rule: entitlements are enforced on the server. Every /api/admin/*
 * handler starts with `requireAdminFor(req)`; apps/server's admin test
 * checks each route answers 401 signed out and 403 for a non-admin.
 */

import {
  auditDb,
  InvariantViolation,
  formatAudit,
  isCleanAudit,
  type GraphAudit,
} from "@/data/invariants";
import type { DbExecutor } from "@/graph/load";
import { getSessionFor } from "./request-session";

type Session = NonNullable<Awaited<ReturnType<typeof getSessionFor>>>;

const roleOf = (session: Session | null) =>
  (session?.user as { role?: string } | undefined)?.role;

/** The admin's session for a request, or the 401/403 to send instead. */
export async function adminSessionFor(
  headers: Headers,
): Promise<{ session: Session; denied: null } | { session: null; denied: Response }> {
  const session = await getSessionFor(headers);
  if (!session) {
    return { session: null, denied: Response.json({ error: "unauthorized" }, { status: 401 }) };
  }
  if (roleOf(session) !== "admin") {
    return { session: null, denied: Response.json({ error: "forbidden" }, { status: 403 }) };
  }
  return { session, denied: null };
}

/**
 * Guard for admin API handlers: a Response on failure (401 if not signed
 * in, 403 if signed in without the admin role) so callers can early-return,
 * `null` when the request is an admin's. Mirrors the UI gate in
 * /admin/layout.tsx.
 */
export async function requireAdminFor(req: { headers: Headers }): Promise<Response | null> {
  return (await adminSessionFor(req.headers)).denied;
}

/** True if the request's session belongs to an admin. */
export async function isAdminFor(headers: Headers): Promise<boolean> {
  return roleOf(await getSessionFor(headers)) === "admin";
}

/**
 * Run the graph-shape audit against the current DB state through the
 * given executor (pass `tx` from inside a transaction so uncommitted
 * writes are visible). If the audit fails, throws `InvariantViolation`
 * so the surrounding transaction rolls back — catch at the route
 * boundary with `isInvariantViolation` and return `invariantResponse`.
 */
export async function assertInvariants(executor: DbExecutor): Promise<void> {
  const audit = await auditDb(executor);
  if (!isCleanAudit(audit)) {
    throw new InvariantViolation(audit);
  }
}

/** Standard 422 shape for an audit-failure response. Matches the JSON the
 *  admin UI expects when surfacing the offender list. */
export function invariantResponse(audit: GraphAudit): Response {
  return Response.json(
    {
      error: "invariant_violation",
      message: formatAudit(audit),
      audit,
    },
    { status: 422 },
  );
}

/** Classifier for catch blocks that want to peel off an InvariantViolation
 *  and return 422 while rethrowing anything else. */
export function isInvariantViolation(err: unknown): err is InvariantViolation {
  return err instanceof InvariantViolation;
}
