/**
 * Node-side start-up for the Next app (T-0553).
 *
 * When SERVER_ORIGIN is set, Next proxies the admin API to apps/server, so
 * admin writes reload the server's snapshot, not this one. Follow the
 * server's announcements (src/graph/live-sync.ts) so the pages Next still
 * renders from its own snapshot (item pages, the sitemap, Link pages) pick
 * up the edit. Joining also makes this process announce its own reloads,
 * for anything that still reloads here. Unset (a single-process deploy),
 * Next serves the admin API itself and there is no one to sync with.
 */

import { reloadSnapshot } from "@/graph/live";
import { followSnapshotReloads } from "@/graph/live-sync";

export async function registerNode(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (!env.SERVER_ORIGIN) return;
  // `next build` loads this too; there's no database to listen on then.
  if (env.NEXT_PHASE === "phase-production-build") return;
  try {
    await followSnapshotReloads(async () => {
      const snap = await reloadSnapshot({ announce: false });
      console.log(`[next] snapshot reloaded on announce (v${snap.version}, ${snap.snapshot.nodes.size} items)`);
    });
  } catch (err) {
    // Pages keep serving the snapshot they have; log rather than fail boot.
    console.error("[next] could not follow snapshot reloads", err);
  }
}
