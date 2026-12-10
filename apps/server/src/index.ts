/**
 * apps/server entry: `npm run dev -w apps/server` (tsx watch) in dev,
 * `node dist/index.js` after `npm run build -w apps/server`.
 *
 * Env: DATABASE_URL, CODE_SEED (must match the Next app's, so item and link
 * codes agree across both), PORT (default 4000), LISTEN_HOST (default
 * 0.0.0.0), NEXT_ORIGIN (optional: forward unserved paths to Next), the
 * gate vars the Next middleware reads (ORIGIN_LOCK_SECRET,
 * ORIGIN_LOCK_DISABLED, STEALTH_MODE, NEXT_PUBLIC_SITE_URL), and Better
 * Auth's (BETTER_AUTH_SECRET, BETTER_AUTH_URL; the same values as the Next
 * app's) for the routes that read the session (Link since T-0548, admin
 * since T-0553), and the admin and cron routes' own (CRON_SECRET, RESEND_*
 * and the rest the Next app sets for them). Combine (T-0566) needs
 * COMBINE_SIGNING_SECRET, the same as the Next app's, to read and mint the
 * guest cookie; DEV_LOGIN_KEY only in dev, for the thin-client routes.
 */

import { serve } from "@hono/node-server";
import { closeDb } from "@/db/client";
import { getLiveSnapshot, reloadSnapshot } from "@/graph/live";
import { followSnapshotReloads } from "@/graph/live-sync";
import { createApp } from "./app";

const port = Number(process.env.PORT || 4000);
const hostname = process.env.LISTEN_HOST || "0.0.0.0";
const nextOrigin = process.env.NEXT_ORIGIN || undefined;

if (!process.env.CODE_SEED) {
  console.warn(
    "[server] CODE_SEED is unset: item codes are random per process and won't match the Next app's.",
  );
}

const app = createApp({ nextOrigin });
const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(
    `[server] listening on ${hostname}:${info.port}${nextOrigin ? `, forwarding the rest to ${nextOrigin}` : ""}`,
  );
});

// Load the snapshot now rather than on the first request. Join the reload
// group (src/graph/live-sync.ts): rebuild whenever another process announces
// a reload, and announce our own (admin writes, since T-0553) so Next's pages
// follow; Next joins from src/instrumentation-node.ts when SERVER_ORIGIN is set.
getLiveSnapshot().catch((err: unknown) => console.error("[server] snapshot load failed", err));
followSnapshotReloads(async () => {
  const snap = await reloadSnapshot({ announce: false });
  console.log(`[server] snapshot reloaded on announce (v${snap.version}, ${snap.snapshot.nodes.size} items)`);
}).catch((err: unknown) =>
  console.error("[server] could not follow snapshot reloads", err),
);

let stopping = false;
function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`[server] ${signal}: closing`);
  server.close(() => {
    closeDb().finally(() => process.exit(0));
  });
  // Don't hang a deploy on a stuck keep-alive socket.
  setTimeout(() => process.exit(0), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
