#!/bin/sh
# apps/server's predeploy (runbook Phase 2d, T-0568). Railway's
# preDeployCommand on the server service runs this from the server image
# (apps/server/Dockerfile copies it to /app/scripts/predeploy.sh), with the
# service's variables, before the new deployment takes traffic.
#
# The web service runs its own scripts/predeploy.sh from the web image until
# Next is retired. Both may run at once: migrate holds a Postgres advisory
# lock (src/db/migrate.ts), and every later step is idempotent.
#
# Steps, as in package.json's `predeploy`:
#   migrate                         fatal: never serve against an old schema
#   seed-if-empty                   fatal: a no-op unless `items` is empty
#   backfill-handles                non-fatal, idempotent
#   invalidate-stale-combine-runs   non-fatal; run-store also invalidates lazily
#   compute-daily-difficulty        never fails (exits 0, time-budgeted by
#                                   DAILY_DIFFICULTY_BUDGET_MS, default 12 min;
#                                   DAILY_DIFFICULTY_SKIP=1 skips it). Here
#                                   rather than on the web: the server owns
#                                   the daily cron and the Combine routes.
set -e
echo "predeploy (server): migrate..."
node dist-scripts/migrate.js
echo "predeploy (server): seed-if-empty..."
node dist-scripts/seed-if-empty.js
echo "predeploy (server): backfill-handles..."
node dist-scripts/backfill-handles.js || echo "predeploy (server): backfill-handles failed (non-fatal)"
echo "predeploy (server): invalidate-stale-combine-runs..."
node dist-scripts/invalidate-stale-combine-runs.js || echo "predeploy (server): invalidate-stale-combine-runs failed (non-fatal)"
echo "predeploy (server): compute-daily-difficulty..."
node dist-scripts/compute-daily-difficulty.js || echo "predeploy (server): compute-daily-difficulty failed (non-fatal)"
echo "predeploy (server): done."
