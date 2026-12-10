/**
 * Path and evidence (T-0548, runbook Phase 2c, second group): the shortest
 * route between two items and one link's evidence. The handlers live in
 * src/api/path-evidence.ts and the Next route files call the same ones, so
 * both answer alike; the contract suite checks both.
 *
 * Next proxies these paths here when SERVER_ORIGIN is set: keep
 * PROXIED_SOURCES (../proxied.ts) in step with the routes below.
 */

import { Hono } from "hono";
import { evidenceHandler, pathHandler } from "@/api/path-evidence";

export const pathEvidenceRoutes = new Hono();

pathEvidenceRoutes.get("/api/path", (c) => pathHandler(c.req.raw));
pathEvidenceRoutes.get("/api/links/:code/evidence", (c) =>
  evidenceHandler(c.req.raw, c.req.param("code")),
);
