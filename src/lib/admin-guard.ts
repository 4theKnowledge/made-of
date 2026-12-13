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
 *
 * Admin writes (T-0603, runbook Phase 4b steps 2 and 3):
 * - Every write an admin makes is audit-logged here (./admin-audit), before
 *   the handler runs; never the body.
 * - A write from the native app (it sends `x-made-of-client: app`) also needs
 *   a step-up recorded for this session within the last 5 minutes (POST
 *   /api/admin/step-up, after the app's Face ID, fingerprint or passcode
 *   check); otherwise 403 `step_up_required`. The server can't verify the
 *   biometric check, only that the app asked for one: this guards against
 *   an unlocked, unattended phone, not a hostile client (which could send
 *   the step-up call itself, and could leave the header off). The web admin
 *   sends no such header and works as before.
 */

import {
  auditDb,
  InvariantViolation,
  formatAudit,
  isCleanAudit,
  type GraphAudit,
  newProblems,
} from "@/data/invariants";
import { and, eq, gt } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import type { DbExecutor } from "@/graph/load";
import { isAdminWrite, recordAdminWrite } from "./admin-audit";
import { getSessionFor } from "./request-session";
import { isReviewEmail } from "./review-login";

/** How long a step-up covers app admin writes. The app re-asks a little sooner. */
export const STEP_UP_WINDOW_MS = 5 * 60_000;
/**
 * How long a step-up covers app admin reads: the short admin session
 * (T-0607, D16). The account's sign-in lasts as usual; admin access from
 * the app lapses 15 minutes after the last Face ID check.
 */
export const ADMIN_SESSION_WINDOW_MS = 15 * 60_000;
/** The header the native app sends on every request (apps/app lib/cookies.ts). */
export const APP_CLIENT_HEADER = "x-made-of-client";
/** The one admin write that doesn't need a step-up: it records one. */
export const STEP_UP_PATH = "/api/admin/step-up";

/** What the gate reads off a request: headers, plus method and URL for writes. */
export type AdminRequest = { headers: Headers; method?: string; url?: string };

type Session = NonNullable<Awaited<ReturnType<typeof getSessionFor>>>;

// The App Review account (T-0609) is never staff, whatever its role says:
// its code is shared with Apple, so the gate reads it as a player.
const roleOf = (session: Session | null) =>
  isReviewEmail(session?.user?.email) ? undefined : (session?.user as { role?: string } | undefined)?.role;

/** True when the request comes from the native app. */
export const fromApp = (headers: Headers) => headers.get(APP_CLIENT_HEADER) === "app";

/** True when this session stepped up within `windowMs` (default: the write window). */
export async function hasFreshStepUp(sessionId: string | undefined, windowMs = STEP_UP_WINDOW_MS): Promise<boolean> {
  if (!sessionId) return false;
  const since = new Date(Date.now() - windowMs);
  const rows = await getDb()
    .select({ at: schema.adminStepUps.steppedUpAt })
    .from(schema.adminStepUps)
    .where(and(eq(schema.adminStepUps.sessionId, sessionId), gt(schema.adminStepUps.steppedUpAt, since)))
    .limit(1);
  return rows.length > 0;
}

/**
 * The admin's session for a request, or the response to send instead: 401
 * signed out, 403 `forbidden` without the admin role, 403
 * `step_up_required` for an app request without a fresh step-up (5 minutes
 * for writes, 15 for reads: the short admin session). Pass the
 * request itself (not only its headers) so writes are logged and stepped up;
 * bare headers are treated as a read.
 */
export async function adminSessionFor(
  req: Headers | AdminRequest,
): Promise<{ session: Session; denied: null } | { session: null; denied: Response }> {
  const r: AdminRequest = req instanceof Headers ? { headers: req } : req;
  const session = await getSessionFor(r.headers);
  if (!session) {
    return { session: null, denied: Response.json({ error: "unauthorized" }, { status: 401 }) };
  }
  if (roleOf(session) !== "admin") {
    return { session: null, denied: Response.json({ error: "forbidden" }, { status: 403 }) };
  }
  const sessionId = (session.session as { id?: string } | undefined)?.id;
  const write = isAdminWrite(r.method);
  if (!write && fromApp(r.headers) && !(await hasFreshStepUp(sessionId, ADMIN_SESSION_WINDOW_MS))) {
    return { session: null, denied: Response.json({ error: "step_up_required" }, { status: 403 }) };
  }
  if (write && r.url) {
    const path = new URL(r.url, "http://local").pathname;
    const entry = { userId: session.user.id, method: r.method!, path, client: auditClient(r.headers) };
    if (path !== STEP_UP_PATH && fromApp(r.headers) && !(await hasFreshStepUp(sessionId))) {
      await recordAdminWrite(req, { ...entry, status: 403 });
      return { session: null, denied: Response.json({ error: "step_up_required" }, { status: 403 }) };
    }
    await recordAdminWrite(req, entry);
  }
  return { session, denied: null };
}

/** The `x-made-of-client` header for the audit row (`kb-mcp`), when it is a
 *  short lowercase name (KB playbook G6). */
function auditClient(headers: Headers): string | null {
  const v = headers.get("x-made-of-client");
  return v && /^[a-z0-9-]{1,32}$/.test(v) ? v : null;
}

/**
 * Guard for admin API handlers: a Response on failure (401 if not signed
 * in, 403 if signed in without the admin role) so callers can early-return,
 * `null` when the request is an admin's. Mirrors the UI gate in
 * /admin/layout.tsx.
 */
export async function requireAdminFor(req: AdminRequest): Promise<Response | null> {
  return (await adminSessionFor(req)).denied;
}

/** True if the request's session belongs to an admin. */
export async function isAdminFor(headers: Headers): Promise<boolean> {
  return roleOf(await getSessionFor(headers)) === "admin";
}

/**
 * Run the graph-shape audit against the current DB state through the
 * given executor (pass `tx` from inside a transaction so uncommitted
 * writes are visible). If the write introduced a problem, throws
 * `InvariantViolation` so the surrounding transaction rolls back — catch at
 * the route boundary with `isInvariantViolation` and return
 * `invariantResponse`.
 *
 * Only new problems count (T-0606): when the audit isn't clean, it's
 * compared with the committed graph, read outside the transaction, and
 * problems already there (a draft not linked in yet) are let through. The
 * second audit runs only on a dirty graph.
 */
export async function assertInvariants(executor: DbExecutor): Promise<void> {
  const after = await auditDb(executor);
  if (isCleanAudit(after)) return;
  const introduced = newProblems(await auditDb(getDb()), after);
  if (!isCleanAudit(introduced)) {
    throw new InvariantViolation(introduced);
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
