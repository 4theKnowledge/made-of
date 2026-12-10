/**
 * Phase 3's data endpoints (T-0578): Server Component loads as JSON for
 * the app. `/api/home` is the Play tab; `/api/leaderboard` is the
 * leaderboard page's own load (days, targets, the viewer's handle). The
 * Link dailies (`/api/link/daily`, `/api/link/daily/rank`) sit with the
 * other Link routes (./link.ts). The handlers live in src/api and the Next
 * route files re-export them.
 *
 * Next proxies these paths here when SERVER_ORIGIN is set: keep
 * PROXIED_SOURCES (../proxied.ts) in step with DATA_ROUTES.
 */

import { Hono } from "hono";
import { mountWith405, type RouteTable } from "./mount";
import * as home from "@/api/home";
import * as leaderboard from "@/api/leaderboard";

export const DATA_ROUTES: RouteTable = [
  ["/api/home", home], // GET
  ["/api/leaderboard", leaderboard], // GET
];

export const dataRoutes = mountWith405(new Hono(), DATA_ROUTES);
