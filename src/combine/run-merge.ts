/**
 * Anon → user migration for server-authoritative Combine runs (T-0175).
 *
 * When a user signs in for the first time via magic link, Better Auth's
 * user-create hook fires. If the same browser has an anon cookie with
 * active runs, those rows are reassigned to the new user id so the
 * player keeps their mid-run state across the sign-in boundary.
 *
 * Idempotent: a second call with no matching rows is a no-op. Safe to
 * call on every login (not just first) if we ever want to catch
 * returning users with stale anon runs.
 */

import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";

type Db = ReturnType<typeof getDb>;
/** A connection or an open transaction (anything `execute`/`update` works on). */
type Tx = Pick<Db, "execute" | "update">;

/** Reassign all active `combine_runs` rows from `(owner_kind='anon',
 *  owner_id=anonId)` to `(owner_kind='user', owner_id=userId)`.
 *
 *  If the user already has an active run in the same (mode, theme,
 *  dailyKey) slot, the anon row would violate the partial unique index. In that
 *  case the user's existing run wins and the anon row is marked
 *  `invalidated` so the uniqueness constraint holds.
 *
 *  Returns the number of rows reassigned (not counting invalidated
 *  collisions). */
export function mergeAnonRuns(
  anonId: string,
  userId: string,
  tx: Tx = getDb(),
): Promise<{ moved: number; collided: number }> {
  return mergeRuns({ kind: "anon", id: anonId }, userId, tx);
}

/** Every run of one owner (a guest cookie id, or an anonymous account's
 *  user id, T-0577) moved to `userId`, with mergeAnonRuns's collision rule:
 *  the target's active run in the same slot wins, the other is invalidated. */
export async function mergeRuns(
  from: { kind: "anon" | "user"; id: string },
  userId: string,
  tx: Tx = getDb(),
): Promise<{ moved: number; collided: number }> {
  if (from.kind === "user" && from.id === userId) return { moved: 0, collided: 0 };
  // First pass: collide with any user-side active run in the same slot.
  // We do this before the reassign so the unique index doesn't bark.
  const collided = await tx.execute<{ id: string }>(sql`
    UPDATE combine_runs AS src
    SET status = 'invalidated', ended_at = now(), updated_at = now()
    WHERE src.owner_kind = ${from.kind}
      AND src.owner_id = ${from.id}
      AND src.status = 'active'
      AND EXISTS (
        SELECT 1 FROM combine_runs AS u
        WHERE u.owner_kind = 'user'
          AND u.owner_id = ${userId}
          AND u.status = 'active'
          AND u.mode = src.mode
          AND u.theme = src.theme
          AND u.daily_key = src.daily_key
      )
    RETURNING src.id
  `);
  // Second pass: everything else moves across.
  const moved = await tx
    .update(schema.combineRuns)
    .set({ ownerKind: "user", ownerId: userId, updatedAt: new Date() })
    .where(
      and(
        eq(schema.combineRuns.ownerKind, from.kind),
        eq(schema.combineRuns.ownerId, from.id),
      ),
    )
    .returning({ id: schema.combineRuns.id });
  // postgres-js returns an array-like with a `.length` on `execute()`.
  const collidedCount = Array.isArray(collided)
    ? collided.length
    : ((collided as unknown as { length?: number }).length ?? 0);
  return { moved: moved.length, collided: collidedCount };
}
