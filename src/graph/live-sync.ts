/**
 * Keeps more than one process's live snapshot coherent (T-0540, T-0553).
 *
 * While route groups move from Next to apps/server (runbook Phase 2c), both
 * processes hold a snapshot: Next for its pages (item pages, the sitemap,
 * Link pages) and the routes it still serves, the server for the routes it
 * took over. An admin write reloads the snapshot in whichever process
 * served it (the server, once SERVER_ORIGIN proxies /api/admin/* there, or
 * Next on a single-process deploy), so that process announces the reload
 * on a Postgres channel and the others rebuild their own copy. Item codes
 * come out the same in every process because they hash the slug with
 * CODE_SEED, which both must share.
 *
 * One rule both ways: **a process announces iff it follows.** A process
 * joins with `followSnapshotReloads()`: the server always does
 * (apps/server/src/index.ts), Next does when SERVER_ORIGIN is set
 * (src/instrumentation.ts). A single-process deploy joins nothing, so it
 * neither listens nor announces, exactly as before the split.
 *
 * State lives on globalThis: Next loads instrumentation.ts and the route
 * handlers as separate bundles, so module-level state would not be shared
 * between the listener and the routes that announce.
 */

import { randomUUID } from "node:crypto";
import { getRawClient } from "@/db/client";

export const SNAPSHOT_RELOAD_CHANNEL = "made_of_snapshot_reload";

interface SyncState {
  /** Tags our own announcements so a process ignores its own echo. */
  instance: string;
  /** Set by followSnapshotReloads(): this process is in the group. */
  joined: boolean;
  /** The LISTEN, once started, so a second call doesn't listen twice. */
  listening: Promise<void> | null;
}

const g = globalThis as unknown as { __madeOfSnapshotSync?: SyncState };
const state = (g.__madeOfSnapshotSync ??= { instance: randomUUID(), joined: false, listening: null });

/** Tell the other processes the content changed. Fire and forget; a no-op
 *  unless this process follows (there is no one to tell otherwise). */
export function announceSnapshotReload(): void {
  if (!state.joined) return;
  getRawClient()
    .notify(SNAPSHOT_RELOAD_CHANNEL, state.instance)
    .catch((err: unknown) => {
      console.warn("[live snapshot] reload announce failed", err);
    });
}

/**
 * Join the group: rebuild this process's snapshot whenever another process
 * announces, and announce this process's own reloads from now on. Call
 * once per process; later calls are no-ops. `reload` must not announce
 * (pass `reloadSnapshot({ announce: false })`), or two followers would
 * bounce a reload between them forever.
 */
export async function followSnapshotReloads(
  reload: () => Promise<unknown>,
): Promise<void> {
  // Announce even if LISTEN fails below: the peers still need to hear
  // about writes served here.
  state.joined = true;
  state.listening ??= getRawClient()
    .listen(SNAPSHOT_RELOAD_CHANNEL, (payload) => {
      if (payload === state.instance) return;
      reload().catch((err: unknown) => {
        console.error("[live snapshot] reload after announce failed", err);
      });
    })
    .then(() => undefined)
    .catch((err: unknown) => {
      state.listening = null;
      throw err;
    });
  return state.listening;
}

/** Test seam: forget joining (the instance id stays). */
export function resetSnapshotSyncForTesting(): void {
  state.joined = false;
  state.listening = null;
}
