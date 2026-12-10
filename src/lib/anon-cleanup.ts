import { sql, type SQL } from "drizzle-orm";
import { getDb, getRawClient } from "@/db/client";
import { deleteAccount, type DeleteTx } from "./account-delete";
import { ACTIVITY_SOURCES, idleCutoff } from "./anon-cleanup-rules";

/**
 * Anonymous-account clean-up (T-0589, runbook section 5a): deletes
 * anonymous accounts with no activity for IDLE_MONTHS and no purchase. The
 * rule is in ./anon-cleanup-rules.ts; this file is the SQL for it and the
 * run.
 *
 * Triggered daily by a Railway cron service (POST
 * /api/internal/accounts/anon-cleanup with x-cron-secret) and by hand from
 * /admin/debug (POST /api/admin/accounts/anon-cleanup).
 *
 * Safety:
 *   - Deletes only when ANON_CLEANUP_ENABLED=1 and the caller didn't ask
 *     for a dry run; otherwise it's a dry run that counts who would go and
 *     returns a sample of their user ids (never emails).
 *   - A session advisory lock keeps two runs from overlapping. Running twice
 *     is safe anyway: a deleted account can't be selected again.
 *   - Every delete goes through deleteAccount() (src/lib/account-delete.ts),
 *     so scores are anonymised and every other row goes with the user. It
 *     re-checks the rule inside the delete's transaction with the user row
 *     locked, so a player who came back since the batch was read is kept.
 *   - At most MAX_DELETES_PER_RUN per run; the next run carries on.
 */

const LOCK_KEY = 0x0a11_c1ea;
const BATCH = 200;
export const MAX_DELETES_PER_RUN = 5_000;
/** Dry runs list at most this many user ids. */
export const SAMPLE_LIMIT = 1_000;

export interface AnonCleanupResult {
  mode: "delete" | "dry_run";
  /** Accounts with no activity at or after this are idle. ISO. */
  cutoff: string;
  skipped?: "locked";
  batches: number;
  /** Accounts that matched the rule when read. */
  candidates: number;
  deleted: number;
  /** Matched when read, active again by the time of the delete. */
  keptActive: number;
  failed: number;
  /** Stopped at MAX_DELETES_PER_RUN; the next run continues. */
  capped: boolean;
  /** Dry run: up to SAMPLE_LIMIT matching user ids. */
  sample: string[];
}

const ident = (s: string) => sql.raw(`"${s.replace(/"/g, '""')}"`);

/**
 * The rule as a WHERE clause over `"user" u`. Exported for the unit test,
 * which checks its shape; the contract test runs it against Postgres.
 */
export function candidateWhere(cutoff: Date): SQL {
  const at = sql`${cutoff.toISOString()}::timestamptz`;
  const active = ACTIVITY_SOURCES.map((src) => {
    const recent = sql.join(
      src.timeColumns.map((c) => sql`x.${ident(c)} >= ${at}`),
      sql` OR `,
    );
    const extra = src.where ? sql` AND (${sql.raw(src.where)})` : sql``;
    return sql`AND NOT EXISTS (SELECT 1 FROM ${ident(src.table)} x WHERE x.${ident(src.userColumn)} = u.id${extra} AND (${recent}))`;
  });
  return sql`u.is_anonymous = true
    AND u.tier = 'free'
    AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id)
    AND u.created_at < ${at}
    AND u.updated_at < ${at}
    ${sql.join(active, sql`\n    `)}`;
}

function rowsOf<T>(res: unknown): T[] {
  const rows = (res as { rows?: unknown[] }).rows ?? (res as unknown[]);
  return Array.isArray(rows) ? (rows as T[]) : [];
}

async function readBatch(cutoff: Date, after: string): Promise<string[]> {
  const res = await getDb().execute(sql`
    SELECT u.id FROM "user" u
     WHERE ${candidateWhere(cutoff)}
       AND u.id > ${after}
     ORDER BY u.id
     LIMIT ${BATCH}
  `);
  return rowsOf<{ id: string }>(res).map((r) => r.id);
}

/** Inside the delete's transaction: lock the user row and re-apply the rule.
 *  Inserts into FK'd tables wait on the lock, so nothing lands mid-delete. */
function stillIdle(userId: string, cutoff: Date) {
  return async (tx: DeleteTx): Promise<boolean> => {
    const res = await tx.execute(sql`
      SELECT u.id FROM "user" u
       WHERE u.id = ${userId} AND ${candidateWhere(cutoff)}
       FOR UPDATE OF u
    `);
    return rowsOf(res).length === 1;
  };
}

export async function runAnonCleanup(opts: { now?: Date; dryRun?: boolean } = {}): Promise<AnonCleanupResult> {
  const now = opts.now ?? new Date();
  const cutoff = idleCutoff(now);
  const deleting = !opts.dryRun && process.env.ANON_CLEANUP_ENABLED === "1";
  const result: AnonCleanupResult = {
    mode: deleting ? "delete" : "dry_run",
    cutoff: cutoff.toISOString(),
    batches: 0,
    candidates: 0,
    deleted: 0,
    keptActive: 0,
    failed: 0,
    capped: false,
    sample: [],
  };

  const conn = await getRawClient().reserve();
  try {
    const [{ locked }] = await conn<{ locked: boolean }[]>`select pg_try_advisory_lock(${LOCK_KEY}) as locked`;
    if (!locked) return { ...result, skipped: "locked" };
    try {
      await runLocked(cutoff, deleting, result);
    } finally {
      await conn`select pg_advisory_unlock(${LOCK_KEY})`;
    }
  } finally {
    conn.release();
  }
  console.log(
    `[anon-cleanup] done mode=${result.mode} batches=${result.batches} candidates=${result.candidates} ` +
      `deleted=${result.deleted} keptActive=${result.keptActive} failed=${result.failed} capped=${result.capped}`,
  );
  return result;
}

async function runLocked(cutoff: Date, deleting: boolean, result: AnonCleanupResult): Promise<void> {
  let after = "";
  for (;;) {
    const ids = await readBatch(cutoff, after);
    if (ids.length === 0) return;
    result.batches++;
    result.candidates += ids.length;
    after = ids[ids.length - 1];

    if (!deleting) {
      for (const id of ids) if (result.sample.length < SAMPLE_LIMIT) result.sample.push(id);
      console.log(`[anon-cleanup] batch ${result.batches}: ${ids.length} would be deleted (dry run)`);
      continue;
    }

    let deleted = 0;
    let kept = 0;
    let failed = 0;
    for (const id of ids) {
      if (result.deleted >= MAX_DELETES_PER_RUN) {
        result.capped = true;
        break;
      }
      try {
        if (await deleteAccount(id, { onlyIf: stillIdle(id, cutoff) })) {
          result.deleted++;
          deleted++;
        } else {
          result.keptActive++;
          kept++;
        }
      } catch (err) {
        result.failed++;
        failed++;
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[anon-cleanup] delete failed for user ${id}: ${msg}`);
      }
    }
    console.log(
      `[anon-cleanup] batch ${result.batches}: ${ids.length} matched, ${deleted} deleted, ${kept} active again, ${failed} failed`,
    );
    if (result.capped) return;
  }
}
