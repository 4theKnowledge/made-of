/**
 * CI only (T-0522): give a freshly seeded database a Combine daily, so the
 * contract and e2e suites can play today's puzzle.
 *
 * A fresh seed has no `combine_daily_config` row (admins set it at
 * /admin/combine/daily), and without one the daily shows "Check back
 * tomorrow". This script:
 *   1. sets the active daily to `everything` with a small find list, unless
 *      one is already configured;
 *   2. measures item difficulty, time-budgeted like predeploy
 *      (CI_DAILY_BUDGET_MS, default 90 s); a partial measurement is enough
 *      for the solver to pick items, and every day is still verified by sim;
 *   3. fills the schedule the way the nightly cron does (`topUpActiveDaily`),
 *      which covers every open day, today included.
 *
 * Exits non-zero only if today's row is missing at the end: CI should fail
 * here, not halfway through the e2e run. Never point this at a real DB.
 *
 *   DATABASE_URL=... npx tsx scripts/ci/prepare-daily.ts
 */

import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { getLiveSnapshot } from "@/graph/live";
import { getActiveDaily, setActiveDaily } from "@/combine/daily-config-db";
import { buildDailyBundle, topUpActiveDaily } from "@/combine/daily-schedule-db";
import { computeAndStoreDifficulty, difficultyStatus } from "@/combine/difficulty-db";
import { utcDayKey } from "@made-of/core/combine/daily-window";

const DEFAULT_BUDGET_MS = 90 * 1000;

async function main(): Promise<number> {
  const t0 = Date.now();
  let active = await getActiveDaily();
  if (!active) {
    await setActiveDaily("everything", { manifest: { size: 5, bonusSize: 3, partnerBias: 0.3 } });
    active = (await getActiveDaily())!;
    console.log("[ci/prepare-daily] set the active daily: everything, 5 core + 3 bonus");
  }

  const { snapshot } = await getLiveSnapshot();
  const bundle = await buildDailyBundle(snapshot, active.themeCode, active.config);
  const status = await difficultyStatus(bundle, active.themeCode);
  if (status.state !== "ready") {
    const budgetMs = Number(process.env.CI_DAILY_BUDGET_MS) || DEFAULT_BUDGET_MS;
    const r = await computeAndStoreDifficulty(bundle, active.themeCode, { budgetMs });
    console.log(
      `[ci/prepare-daily] difficulty ${r.complete ? "complete" : "partial"}: ` +
        `${r.map.size}/${bundle.outputs.size} items in ${Math.round(r.ms / 1000)}s`,
    );
  }

  const r = await topUpActiveDaily(snapshot);
  if (r?.failed.length) console.warn(`[ci/prepare-daily] unsolved days: ${r.failed.map((f) => f.day).join(", ")}`);
  console.log(`[ci/prepare-daily] wrote ${r?.written.length ?? 0} day(s) for ${r?.themeCode ?? "-"}`);

  const today = utcDayKey();
  const [row] = await getDb()
    .select({ day: schema.combineDailies.day })
    .from(schema.combineDailies)
    .where(and(eq(schema.combineDailies.themeCode, active.themeCode), eq(schema.combineDailies.day, today)));
  if (!row) {
    console.error(`[ci/prepare-daily] no daily for ${today}`);
    return 1;
  }
  console.log(`[ci/prepare-daily] today (${today}) is ready in ${Math.round((Date.now() - t0) / 1000)}s`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error("[ci/prepare-daily] failed:", err);
    process.exit(1);
  });
