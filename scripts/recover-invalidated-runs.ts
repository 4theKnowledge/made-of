/**
 * One-off recovery (T-0618): bank every invalidated Combine run that was
 * never banked. Before T-0619, engine bumps and admin edits invalidated
 * in-flight runs without writing a result, so signed-in players lost those
 * runs' scores and finds (found in production on 11 Dec 2026).
 *
 * Uses the same banker invalidation now uses (src/combine/run-bank.ts):
 * idempotent by run id, one result per daily day, guests skipped.
 *
 *   npx tsx scripts/recover-invalidated-runs.ts            # dry run
 *   npx tsx scripts/recover-invalidated-runs.ts --apply    # write
 */

import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "../src/db/client";
import { bankRun, type BankOutcome } from "../src/combine/run-bank";

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const r = schema.combineRuns;
  const runs = await getDb()
    .select()
    .from(r)
    .where(
      and(
        eq(r.status, "invalidated"),
        eq(r.ownerKind, "user"),
        sql`(coalesce((${r.stateJson}->>'score')::int, 0) > 0 or jsonb_array_length(coalesce(${r.stateJson}->'found', '[]'::jsonb)) > 0)`,
      ),
    )
    .orderBy(r.createdAt);

  const tally: Record<string, number> = {};
  const perUser = new Map<string, { runs: number; score: number; finds: number }>();
  for (const run of runs) {
    const outcome: BankOutcome = await bankRun(run, { reason: "recovery", dryRun: !apply });
    tally[outcome] = (tally[outcome] ?? 0) + 1;
    if (outcome === "banked" || outcome === "discoveries-only") {
      const st = run.stateJson as { score?: number; found?: string[] };
      const u = perUser.get(run.ownerId) ?? { runs: 0, score: 0, finds: 0 };
      u.runs += 1;
      if (outcome === "banked") u.score += st.score ?? 0;
      u.finds += st.found?.length ?? 0;
      perUser.set(run.ownerId, u);
    }
    console.log(
      `${outcome.padEnd(24)} ${run.id} ${run.mode.padEnd(7)} ${run.dailyKey || "-"} eng ${run.engineVersion} score ${(run.stateJson as { score?: number }).score ?? 0}`,
    );
  }
  console.log(`\n${apply ? "APPLIED" : "DRY RUN"}: ${runs.length} candidate run(s)`, JSON.stringify(tally));
  for (const [user, u] of perUser) {
    console.log(`  user ${user.slice(0, 8)}…  runs ${u.runs}  score +${u.score}  finds (with repeats) ${u.finds}`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[recover-invalidated-runs] failed:", err);
    process.exit(1);
  });
