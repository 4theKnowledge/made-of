/**
 * Predeploy: measure daily item difficulty for the active daily theme
 * (T-0392), so prod never sits in "measuring… daily builds paused" after a
 * deploy that changes the engine or measurement settings.
 *
 * Runs the new code against the live DB, building the daily bundle exactly
 * as the web process will, so the stored key matches what it expects.
 * Incremental: entries whose build chain didn't change are reused, so a
 * deploy without an engine/sim change takes seconds.
 *
 * Never blocks a deploy:
 *   - time-budgeted (DAILY_DIFFICULTY_BUDGET_MS, default 12 min); progress
 *     is checkpointed, and runtime finishes anything left;
 *   - any error is logged and the script still exits 0.
 * Set DAILY_DIFFICULTY_SKIP=1 to skip it entirely.
 */

import { getLiveSnapshot } from "@/graph/live";
import { getActiveDaily } from "@/combine/daily-config-db";
import { buildDailyBundle } from "@/combine/daily-schedule-db";
import { computeAndStoreDifficulty, difficultyStatus } from "@/combine/difficulty-db";

const DEFAULT_BUDGET_MS = 12 * 60 * 1000;

async function main(): Promise<void> {
  if (process.env.DAILY_DIFFICULTY_SKIP === "1") {
    console.log("[compute-daily-difficulty] skipped (DAILY_DIFFICULTY_SKIP=1)");
    return;
  }
  const active = await getActiveDaily();
  if (!active) {
    console.log("[compute-daily-difficulty] no active daily; nothing to do");
    return;
  }
  const budgetMs = Number(process.env.DAILY_DIFFICULTY_BUDGET_MS) || DEFAULT_BUDGET_MS;
  const { snapshot } = await getLiveSnapshot();
  const bundle = await buildDailyBundle(snapshot, active.themeCode, active.config);
  const status = await difficultyStatus(bundle, active.themeCode);
  if (status.state === "ready") {
    console.log(
      `[compute-daily-difficulty] theme=${active.themeCode} already up to date (${status.items} items)`,
    );
    return;
  }
  console.log(
    `[compute-daily-difficulty] theme=${active.themeCode} items=${bundle.outputs.size} budget=${Math.round(budgetMs / 1000)}s`,
  );
  let lastLog = 0;
  const r = await computeAndStoreDifficulty(bundle, active.themeCode, {
    budgetMs,
    onProgress: (done, total) => {
      if (Date.now() - lastLog > 30_000) {
        lastLog = Date.now();
        console.log(`[compute-daily-difficulty] ${done}/${total}`);
      }
    },
  });
  console.log(
    `[compute-daily-difficulty] ${r.complete ? "done" : "budget reached, runtime will finish"}: ` +
      `${r.map.size}/${bundle.outputs.size} items, reused=${r.reused} measured=${r.measured} in ${Math.round(r.ms / 1000)}s`,
  );
}

main()
  .catch((err) => {
    // Never fail the deploy over this; runtime computes on demand.
    console.error("[compute-daily-difficulty] failed (deploy continues):", err);
  })
  .finally(() => process.exit(0));
