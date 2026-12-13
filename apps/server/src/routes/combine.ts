/**
 * Combine (T-0566, runbook Phase 2c): runs (start, resume, checkpoint,
 * finish and the rescue paths), the daily's status and leaderboard, the
 * collection, reactions, themes and the tutorial flag, plus the dev-gated
 * thin-client routes (move, item, book, tutorial; src/lib/dev-gate.ts). The
 * handlers live in src/api/combine, one module per route with the path
 * mirrored, and the Next route files under src/app/api/combine re-export
 * them. Sessions and the guest cookie come from the request's own headers
 * (src/api/combine/request.ts); a guest's first /runs/start mints the
 * cookie here, signed with COMBINE_SIGNING_SECRET. A method a route file
 * doesn't export is a 405, as on Next.
 *
 * Next proxies these paths here when SERVER_ORIGIN is set: keep
 * PROXIED_SOURCES (../proxied.ts) in step with COMBINE_ROUTES.
 */

import { Hono } from "hono";
import { mountWith405, type RouteTable } from "./mount";
import * as collection from "@/api/combine/collection";
import * as dailyLeaderboard from "@/api/combine/daily/leaderboard";
import * as dailyStatus from "@/api/combine/daily/status";
import * as reactions from "@/api/combine/reactions";
import * as runsActive from "@/api/combine/runs/active";
import * as runsStaleDaily from "@/api/combine/runs/stale-daily";
import * as runsStart from "@/api/combine/runs/start";
import * as runBook from "@/api/combine/runs/[id]/book";
import * as runCheckpoint from "@/api/combine/runs/[id]/checkpoint";
import * as runEvidence from "@/api/combine/runs/[id]/evidence";
import * as runFinalizeLegacy from "@/api/combine/runs/[id]/finalize-legacy";
import * as runFinalizeStale from "@/api/combine/runs/[id]/finalize-stale";
import * as runFinish from "@/api/combine/runs/[id]/finish";
import * as runItem from "@/api/combine/runs/[id]/item";
import * as runMove from "@/api/combine/runs/[id]/move";
import * as runMoves from "@/api/combine/runs/[id]/moves";
import * as runStartDaily from "@/api/combine/runs/[id]/start-daily";
import * as themes from "@/api/combine/themes";
import * as tutorial from "@/api/combine/tutorial";
import * as tutorialSeen from "@/api/combine/tutorial-seen";

export const COMBINE_ROUTES: RouteTable = [
  ["/api/combine/collection", collection], // GET, POST (410)
  ["/api/combine/daily/leaderboard", dailyLeaderboard], // GET
  ["/api/combine/daily/status", dailyStatus], // GET
  ["/api/combine/reactions", reactions], // GET, POST
  ["/api/combine/runs/active", runsActive], // GET
  ["/api/combine/runs/stale-daily", runsStaleDaily], // GET
  ["/api/combine/runs/start", runsStart], // POST
  ["/api/combine/runs/:id/book", runBook], // GET, dev-gated
  ["/api/combine/runs/:id/checkpoint", runCheckpoint], // POST
  ["/api/combine/runs/:id/evidence", runEvidence], // GET (T-0762)
  ["/api/combine/runs/:id/finalize-legacy", runFinalizeLegacy], // POST
  ["/api/combine/runs/:id/finalize-stale", runFinalizeStale], // POST
  ["/api/combine/runs/:id/finish", runFinish], // POST
  ["/api/combine/runs/:id/item", runItem], // GET, dev-gated
  ["/api/combine/runs/:id/move", runMove], // GET, POST, dev-gated
  ["/api/combine/runs/:id/moves", runMoves], // POST (T-0645; deprecated by T-0647)
  ["/api/combine/runs/:id/start-daily", runStartDaily], // POST
  ["/api/combine/themes", themes], // GET
  ["/api/combine/tutorial", tutorial], // POST, dev-gated
  ["/api/combine/tutorial-seen", tutorialSeen], // GET, POST
];

export const combineRoutes = mountWith405(new Hono(), COMBINE_ROUTES);
