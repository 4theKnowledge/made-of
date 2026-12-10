import { migrate } from "drizzle-orm/postgres-js/migrator";
import { closeDb, getDb, getRawClient } from "./client";

/**
 * Session advisory lock held while migrations run (T-0568). From Phase 2d
 * two Railway services (the web and apps/server) each run the predeploy
 * chain, possibly at the same moment; the second waits here, then finds
 * nothing left to apply. Released when the connection closes, so a crashed
 * run can't leave it held.
 */
const MIGRATE_LOCK_KEY = 0x6d16_7a7e;

async function main() {
  const db = getDb();
  const conn = await getRawClient().reserve();
  try {
    await conn`select pg_advisory_lock(${MIGRATE_LOCK_KEY})`;
    try {
      await migrate(db, { migrationsFolder: "./drizzle" });
    } finally {
      await conn`select pg_advisory_unlock(${MIGRATE_LOCK_KEY})`;
    }
  } finally {
    conn.release();
  }
  await closeDb();
  console.log("migrations applied");
}

main().catch(async (err) => {
  console.error(err);
  await closeDb();
  process.exit(1);
});
