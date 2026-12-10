/**
 * Keeps more than one process's live snapshot coherent (T-0540).
 *
 * While route groups move from Next to apps/server (runbook Phase 2c), both
 * processes hold a snapshot: Next for its pages and the routes it still
 * serves, the server for the routes it took over. Admin edits reload the
 * snapshot in whichever process served them (Next, today), so that process
 * announces the reload on a Postgres channel and the others rebuild their
 * own copy. Item codes come out the same in every process because they hash
 * the slug with CODE_SEED, which both must share.
 *
 * Announcing is off unless this process proxies to a server
 * (SERVER_ORIGIN set), so a single-process deploy does exactly what it did
 * before. A process opts in to following with `followSnapshotReloads()`.
 */

import { randomUUID } from "node:crypto";
import { getRawClient } from "@/db/client";

const CHANNEL = "made_of_snapshot_reload";
/** Tags our own announcements so a process ignores its own echo. */
const INSTANCE = randomUUID();

/** Tell the other processes the content changed. Fire and forget. */
export function announceSnapshotReload(): void {
  if (!process.env.SERVER_ORIGIN) return;
  getRawClient()
    .notify(CHANNEL, INSTANCE)
    .catch((err: unknown) => {
      console.warn("[live snapshot] reload announce failed", err);
    });
}

/** Rebuild this process's snapshot whenever another process announces. */
export async function followSnapshotReloads(
  reload: () => Promise<unknown>,
): Promise<void> {
  await getRawClient().listen(CHANNEL, (payload) => {
    if (payload === INSTANCE) return;
    reload().catch((err: unknown) => {
      console.error("[live snapshot] reload after announce failed", err);
    });
  });
}
