/**
 * The Made Of API server (runbook Phase 2c, D7: Hono on Node, one
 * long-running service). Route groups move here from the Next app one at a
 * time; Next proxies them here when SERVER_ORIGIN is set.
 */

import { Hono } from "hono";
import { forwardTo } from "./forward";
import { gates, securityHeaders } from "./gates";
import { accountRoutes } from "./routes/account";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import { combineRoutes } from "./routes/combine";
import { dataRoutes } from "./routes/data";
import { internalRoutes } from "./routes/internal";
import { itemRoutes } from "./routes/items";
import { linkRoutes } from "./routes/link";
import { miscRoutes } from "./routes/misc";
import { pathEvidenceRoutes } from "./routes/path-evidence";

export interface AppOptions {
  /** Where to forward paths the server doesn't serve yet (the Next app). */
  nextOrigin?: string;
}

export function createApp({ nextOrigin }: AppOptions = {}) {
  const app = new Hono();

  app.use(securityHeaders);
  app.use(gates);

  // Same body as Next's /api/health; ungated, for Railway's probe.
  app.get("/api/health", (c) => c.json({ ok: true }));

  app.route("/", itemRoutes);
  app.route("/", pathEvidenceRoutes);
  app.route("/", linkRoutes);
  app.route("/", accountRoutes);
  app.route("/", authRoutes);
  app.route("/", miscRoutes);
  app.route("/", combineRoutes);
  app.route("/", dataRoutes);
  app.route("/", adminRoutes);
  app.route("/", internalRoutes);

  if (nextOrigin) app.all("*", forwardTo(nextOrigin));
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((err, c) => {
    console.error(`[server] ${c.req.method} ${new URL(c.req.url).pathname}`, err);
    return c.json({ error: "internal" }, 500);
  });

  return app;
}
