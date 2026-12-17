/**
 * Every player-facing API route and its contract (T-0498). `routes.test.ts`
 * fails when a route under src/app/api has no entry here and isn't under an
 * exempt prefix, or when an entry names a route or method that no longer
 * exists.
 */

import { accountRoutes } from "./account";
import { combineRoutes } from "./combine";
import { combineRunRoutes } from "./combine-runs";
import { craftRoutes } from "./craft";
import { forgeRoutes } from "./forge";
import { homeRoutes } from "./home";
import { itemRoutes } from "./items";
import { leaderboardRoutes } from "./leaderboard";
import { linkRoutes } from "./link";
import { miscRoutes } from "./misc";
import type { RouteMap } from "./route";

export const routes = {
  ...linkRoutes,
  ...itemRoutes,
  ...combineRunRoutes,
  ...combineRoutes,
  ...craftRoutes,
  ...accountRoutes,
  ...miscRoutes,
  ...homeRoutes,
  ...leaderboardRoutes,
  ...forgeRoutes,
} satisfies RouteMap;

/** Route prefixes outside the player contract, and why. */
export const EXEMPT_PREFIXES: Record<string, string> = {
  "/api/admin/": "Admin only (role-checked); used by /admin, never by the app.",
  "/api/dev/": "Development only; 404 in production.",
  "/api/internal/": "Cron and job endpoints behind a bearer secret.",
  "/api/auth/": "Better Auth's own handler; its client owns that contract.",
};

export type { Auth, Method, RouteContract, RouteMap } from "./route";
