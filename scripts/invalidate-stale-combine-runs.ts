/**
 * Predeploy: invalidate every `combine_runs` row whose `engine_version`
 * doesn't match the current `ENGINE_VERSION`.
 *
 * `getActiveRun` / `listActiveRuns` already lazy-invalidate stale rows,
 * but they only fire when the row is read. A proactive sweep at deploy
 * time keeps the active-runs set clean for background jobs, dashboards,
 * and admin tooling — and stops stale rows from quietly accumulating
 * when users never return to play again.
 *
 * Banks every run first (T-0619): a signed-in player's stored state is
 * written as a finished result and its finds join their collection, so a
 * bump really does "end and bank". Before T-0619 it banked nothing.
 *
 * Idempotent: a no-op after the first call per deploy. Safe to run
 * concurrently across replicas (two UPDATEs touching the same rows is
 * the same UPDATE), but the typical Railway deploy only runs this once.
 */

import { lt } from "drizzle-orm";
import { schema } from "../src/db/client";
import { bankAndInvalidate } from "../src/combine/run-store";
import { ENGINE_VERSION } from "../src/combine/engine";

async function main(): Promise<void> {
  // Bank each run first (T-0619): its stored state becomes a finished
  // result and its finds join the player's collection.
  const count = await bankAndInvalidate(lt(schema.combineRuns.engineVersion, ENGINE_VERSION), "engine-bump");
  console.log(
    `[invalidate-stale-combine-runs] current ENGINE_VERSION=${ENGINE_VERSION}, banked and invalidated ${count} active stale run(s)`,
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[invalidate-stale-combine-runs] failed:", err);
    process.exit(1);
  });
