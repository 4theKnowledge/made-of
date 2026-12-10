/**
 * Moving an anonymous account's data onto the account it signs in to
 * (T-0577, runbook section 5a). Better Auth's anonymous plugin calls this
 * from `onLinkAccount` when an anonymous player signs in (email code, magic
 * link, later Apple, Google or a passkey), then deletes the anonymous user.
 * The target is either a brand-new account or one the player already had
 * (signing in on a second device): both get the union.
 *
 * One transaction, per table:
 *   - combine_runs: every run moves (run-merge's rule: where both have an
 *     active run in the same slot, the target's wins, the other is
 *     invalidated).
 *   - combine_discoveries (endless and daily scopes): unioned. A shared item
 *     keeps the earlier first find and every recipe signature from both.
 *   - progress (scores, theme completions, Link results): moved. Link result
 *     ids embed the user id, so they're renamed; where the target already
 *     has a result for that day, the target's stands and the anonymous one
 *     is kept unlinked (as account deletion does), so it can't double-rank.
 *   - link_runs, notification_prefs, reactions: moved where the target has
 *     no row of its own for the same key (the target's explicit choice wins).
 *   - feedback and reports: re-attributed.
 *   - the target's user row: tutorial seen if either had seen it; time zone
 *     taken from the anonymous account if the target has none.
 * Whatever is left behind goes with the anonymous user row (FK cascades).
 */

import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { mergeRuns } from "@/combine/run-merge";

export interface MergeSummary {
  runsMoved: number;
  runsCollided: number;
  discoveries: number;
  progress: number;
}

function count(res: unknown): number {
  const rows = (res as { rows?: unknown[] }).rows ?? (res as unknown[]);
  return Array.isArray(rows) ? rows.length : 0;
}

export async function mergeAnonymousAccount(fromUserId: string, toUserId: string): Promise<MergeSummary> {
  if (fromUserId === toUserId) return { runsMoved: 0, runsCollided: 0, discoveries: 0, progress: 0 };
  const from = fromUserId;
  const to = toUserId;
  return getDb().transaction(async (tx) => {
    const runs = await mergeRuns({ kind: "user", id: from }, to, tx);

    const discoveries = await tx.execute(sql`
      INSERT INTO combine_discoveries AS d (user_id, item_id, scope, first_found_at, recipe_signatures)
      SELECT ${to}, item_id, scope, first_found_at, recipe_signatures
        FROM combine_discoveries
       WHERE user_id = ${from}
      ON CONFLICT (user_id, item_id, scope) DO UPDATE SET
        first_found_at = LEAST(d.first_found_at, EXCLUDED.first_found_at),
        recipe_signatures = ARRAY(
          SELECT DISTINCT s FROM unnest(d.recipe_signatures || EXCLUDED.recipe_signatures) AS s ORDER BY s
        )
      RETURNING d.item_id
    `);
    await tx.execute(sql`DELETE FROM combine_discoveries WHERE user_id = ${from}`);

    // Link results: `link:<user id>:<day>`. Renamed unless the target has
    // that day already.
    const fromPrefix = `link:${from}:`;
    const toPrefix = `link:${to}:`;
    const progress = await tx.execute(sql`
      UPDATE progress AS p
         SET user_id = ${to},
             id = CASE WHEN starts_with(p.id, ${fromPrefix})
                       THEN ${toPrefix} || substr(p.id, ${fromPrefix.length + 1})
                       ELSE p.id END
       WHERE p.user_id = ${from}
         AND NOT (
           starts_with(p.id, ${fromPrefix})
           AND EXISTS (
             SELECT 1 FROM progress q WHERE q.id = ${toPrefix} || substr(p.id, ${fromPrefix.length + 1})
           )
         )
      RETURNING p.id
    `);
    await tx.execute(sql`
      UPDATE progress
         SET user_id = NULL, id = 'anon:' || gen_random_uuid()::text
       WHERE user_id = ${from}
    `);

    await tx.execute(sql`
      UPDATE link_runs AS r SET user_id = ${to}
       WHERE r.user_id = ${from}
         AND NOT EXISTS (SELECT 1 FROM link_runs t WHERE t.user_id = ${to} AND t.day = r.day)
    `);
    await tx.execute(sql`
      UPDATE notification_prefs AS n SET user_id = ${to}
       WHERE n.user_id = ${from}
         AND NOT EXISTS (
           SELECT 1 FROM notification_prefs t
            WHERE t.user_id = ${to} AND t.kind = n.kind AND t.channel = n.channel
         )
    `);
    await tx.execute(sql`
      UPDATE reactions AS r SET user_id = ${to}
       WHERE r.user_id = ${from}
         AND NOT EXISTS (
           SELECT 1 FROM reactions t
            WHERE t.user_id = ${to} AND t.target_kind = r.target_kind AND t.target_id = r.target_id
         )
    `);
    await tx.execute(sql`UPDATE feedback SET user_id = ${to} WHERE user_id = ${from}`);
    await tx.execute(sql`UPDATE reports SET user_id = ${to} WHERE user_id = ${from}`);
    await tx.execute(sql`
      UPDATE "user" AS u
         SET has_seen_combine_tutorial = u.has_seen_combine_tutorial OR a.has_seen_combine_tutorial,
             timezone = COALESCE(u.timezone, a.timezone),
             updated_at = now()
        FROM "user" AS a
       WHERE u.id = ${to} AND a.id = ${from}
    `);

    return {
      runsMoved: runs.moved,
      runsCollided: runs.collided,
      discoveries: count(discoveries),
      progress: count(progress),
    };
  });
}
