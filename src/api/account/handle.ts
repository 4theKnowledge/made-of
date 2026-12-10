/**
 * /api/account/handle: lock in (POST) or reroll (PATCH) the player's
 * leaderboard handle. Framework free, so Next and apps/server serve the
 * same handlers (T-0567).
 */

import { and, eq, isNull, sql } from "drizzle-orm";
import { json, text } from "@/api/respond";
import { getDb, schema } from "@/db/client";
import { isAnonymousUser } from "@/lib/anon-accounts";
import { isValidHandle, randomHandleCandidate } from "@/lib/handle-words";
import { getSessionFor } from "@/lib/request-session";

/** The signed-in user's id, or the response to send: 401 signed out, 403
 *  for an anonymous account (T-0577), which has no handle until it signs in. */
async function handleOwner(req: Request): Promise<{ userId: string } | { error: Response }> {
  const session = await getSessionFor(req.headers);
  if (!session?.user?.id) return { error: text("Unauthorized", 401) };
  if (isAnonymousUser(session.user)) return { error: json({ error: "Sign in to choose a handle." }, 403) };
  return { userId: session.user.id };
}

// Lock the user's handle in. Rejects if a handle is already locked (immutable
// after confirm) or if the submitted value isn't a well-formed, available
// adjective-noun pair. The write is guarded with `handleLockedAt IS NULL` in
// the WHERE clause so a race between two tabs can only win once.
export async function POST(req: Request): Promise<Response> {
  const owner = await handleOwner(req);
  if ("error" in owner) return owner.error;
  const { userId } = owner;

  let body: { handle?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const raw = typeof body.handle === "string" ? body.handle.trim().toLowerCase() : "";
  if (!isValidHandle(raw)) {
    return json({ error: "Invalid handle" }, 400);
  }

  const db = getDb();

  // Attempt the update. Uses the lower(handle) unique index to catch
  // concurrent claims from a different user.
  try {
    const updated = await db
      .update(schema.authUser)
      .set({ handle: raw, handleLockedAt: new Date() })
      .where(
        and(
          eq(schema.authUser.id, userId),
          isNull(schema.authUser.handleLockedAt),
        ),
      )
      .returning({ id: schema.authUser.id });

    if (updated.length === 0) {
      return json({ error: "Handle already locked" }, 409);
    }
  } catch (err) {
    // Unique violation code from Postgres.
    const code = (err as { code?: string }).code;
    if (code === "23505") {
      return json({ error: "Handle already taken" }, 409);
    }
    throw err;
  }

  return json({ ok: true, handle: raw });
}

// Replace the user's unlocked suggestion with a fresh random one. No-op if
// the handle is already locked. The suggestion is written to the user row so
// the client can refresh and read it back from the session.
export async function PATCH(req: Request): Promise<Response> {
  const owner = await handleOwner(req);
  if ("error" in owner) return owner.error;
  const { userId } = owner;

  const db = getDb();

  // Guard against rerolling after lock.
  const [row] = await db
    .select({ lockedAt: schema.authUser.handleLockedAt })
    .from(schema.authUser)
    .where(eq(schema.authUser.id, userId))
    .limit(1);
  if (!row) return text("Not found", 404);
  if (row.lockedAt) {
    return json({ error: "Handle locked" }, 409);
  }

  // Try candidates until one survives the unique index. On conflict we loop;
  // on exhaustion we 503 so the caller can retry.
  for (let i = 0; i < 10; i++) {
    const candidate = randomHandleCandidate();
    try {
      const updated = await db
        .update(schema.authUser)
        .set({ handle: candidate })
        .where(
          and(
            eq(schema.authUser.id, userId),
            isNull(schema.authUser.handleLockedAt),
            // Ensure the candidate isn't held by anyone else (including this
            // user — avoids no-op updates returning stale rows).
            sql`NOT EXISTS (
              SELECT 1 FROM "user" u2
              WHERE lower(u2."handle") = ${candidate}
                AND u2."id" <> ${userId}
            )`,
          ),
        )
        .returning({ handle: schema.authUser.handle });
      if (updated[0]?.handle) {
        return json({ ok: true, handle: updated[0].handle });
      }
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== "23505") throw err;
    }
  }

  return json({ error: "Could not find an available handle" }, 503);
}
