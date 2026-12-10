/**
 * The Link game (T-0548, runbook Phase 2c, third group): the daily, moves,
 * hints, neighbours, give-up, free play, finish, status and leaderboard.
 * The handlers live in src/api/link.ts and the Next route files under
 * src/app/api/link call the same ones. Sessions come from the request's
 * Cookie header (src/lib/request-session.ts), the same Better Auth lookup
 * Next does, so a player signed in on :3000 is signed in here too.
 *
 * Next proxies these paths here when SERVER_ORIGIN is set: keep
 * PROXIED_SOURCES (../proxied.ts) in step with the routes below.
 */

import { Hono } from "hono";
import {
  linkDailyHandler,
  linkFinishHandler,
  linkFreeplayStartHandler,
  linkGiveUpHandler,
  linkHintHandler,
  linkLeaderboardHandler,
  linkMoveHandler,
  linkNeighboursHandler,
  linkStatusHandler,
  linkDaysHandler,
  linkRankHandler,
} from "@/api/link";

export const linkRoutes = new Hono();

linkRoutes.get("/api/link", (c) => linkDailyHandler(c.req.raw));
linkRoutes.post("/api/link/move", (c) => linkMoveHandler(c.req.raw));
linkRoutes.post("/api/link/hint", (c) => linkHintHandler(c.req.raw));
linkRoutes.post("/api/link/neighbours", (c) => linkNeighboursHandler(c.req.raw));
linkRoutes.post("/api/link/giveup", (c) => linkGiveUpHandler(c.req.raw));
linkRoutes.post("/api/link/freeplay/start", (c) => linkFreeplayStartHandler(c.req.raw));
linkRoutes.post("/api/link/daily/finish", (c) => linkFinishHandler(c.req.raw));
linkRoutes.get("/api/link/daily/status", (c) => linkStatusHandler(c.req.raw));
linkRoutes.get("/api/link/daily/leaderboard", (c) => linkLeaderboardHandler(c.req.raw));
// Phase 3 data endpoints (T-0578).
linkRoutes.get("/api/link/daily", (c) => linkDaysHandler(c.req.raw));
linkRoutes.get("/api/link/daily/rank", (c) => linkRankHandler(c.req.raw));
