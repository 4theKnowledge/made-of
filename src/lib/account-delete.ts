import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";

/**
 * Delete a player's account (T-0509). The only deletion path today is the
 * player's own DELETE /api/account; any future admin delete must call this
 * too, never `db.delete(authUser)` on its own.
 *
 * One transaction, per table:
 *   - progress (scores): kept, anonymised. `user_id` goes to NULL and the
 *     row gets a fresh `anon:` id (Link result ids embed the user id).
 *     Every reader either filters by user id or INNER JOINs "user", so an
 *     anonymised row drops out of leaderboards and stats.
 *   - combine_runs (owner_kind 'user'): deleted. No FK, so done here.
 *   - reports: kept for triage, unattributed. No FK.
 *   - subscriptions: deleted. No FK. (Nothing writes it yet; once Stripe is
 *     wired, cancelling the Stripe subscription belongs here too.)
 *   - verification: pending magic links and sign-in codes for the email,
 *     deleted.
 *   - user row: deleted, which cascades to session, account, link_runs,
 *     combine_discoveries, notification_prefs, notification_sends,
 *     code_redemptions and reactions, and sets feedback.user_id to NULL.
 *
 * The orphan cleanup for accounts deleted before this existed is
 * drizzle/0036_anonymise_deleted_players.sql, which does the same to rows
 * whose user no longer exists.
 */
export async function deleteAccount(userId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const [user] = await tx
      .select({ email: schema.authUser.email })
      .from(schema.authUser)
      .where(eq(schema.authUser.id, userId));

    await tx.execute(sql`
      UPDATE progress
         SET user_id = NULL,
             id = 'anon:' || gen_random_uuid()::text,
             result = result - ${`{${IDENTIFYING_RESULT_KEYS.join(",")}}`}::text[]
       WHERE user_id = ${userId}
    `);
    await tx
      .delete(schema.combineRuns)
      .where(and(eq(schema.combineRuns.ownerKind, "user"), eq(schema.combineRuns.ownerId, userId)));
    await tx.update(schema.reports).set({ userId: null }).where(eq(schema.reports.userId, userId));
    await tx.delete(schema.subscriptions).where(eq(schema.subscriptions.userId, userId));
    if (user) {
      // Better Auth's magic-link plugin stores `{"type":"magic-link","email":...}`
      // as the value; match the JSON text rather than cast, since other
      // verification kinds needn't be JSON.
      await tx.execute(sql`
        DELETE FROM verification
         WHERE position(lower(${`"email":${JSON.stringify(user.email)}`}) in lower(value)) > 0
      `);
      // Pending email codes (T-0577): the emailOTP plugin keys them
      // `<type>-otp-<email>`.
      const email = user.email.toLowerCase();
      await tx.execute(sql`
        DELETE FROM verification
         WHERE identifier IN (
           ${`sign-in-otp-${email}`}, ${`email-verification-otp-${email}`},
           ${`forget-password-otp-${email}`}, ${`change-email-otp-${email}`}
         )
      `);
    }
    await tx.delete(schema.authUser).where(eq(schema.authUser.id, userId));
  });
}

/**
 * Keys stripped from a kept `progress.result`. Nothing written today
 * carries any of them (results are counts, day keys and item ids); this is
 * the safety net if a writer ever adds one.
 */
export const IDENTIFYING_RESULT_KEYS = ["userId", "user_id", "handle", "name", "email", "ip", "ipAddress"];
