import { sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { adminSessionFor, STEP_UP_WINDOW_MS } from "@/lib/admin-guard";

/**
 * POST /api/admin/step-up: the app calls this right after its local check
 * (Face ID, fingerprint or passcode) to open a STEP_UP_WINDOW_MS window for
 * admin writes on this session (T-0603, runbook Phase 4b step 2). The server
 * can't verify that check, only that the app made this call: it guards
 * against an unlocked, unattended phone, not a hostile client. Admin only,
 * and the one admin write the step-up rule exempts (see ../../lib/admin-guard).
 */
export async function POST(req: Request) {
  const { session, denied } = await adminSessionFor(req);
  if (denied) return denied;
  const sessionId = (session.session as { id?: string } | undefined)?.id;
  if (!sessionId) return Response.json({ error: "no_session" }, { status: 400 });
  const now = new Date();
  await getDb()
    .insert(schema.adminStepUps)
    .values({ sessionId, steppedUpAt: now })
    .onConflictDoUpdate({ target: schema.adminStepUps.sessionId, set: { steppedUpAt: sql`excluded.stepped_up_at` } });
  return Response.json(
    { ok: true, expiresAt: new Date(now.getTime() + STEP_UP_WINDOW_MS).toISOString() },
    { headers: { "cache-control": "private, no-store" } },
  );
}
