/**
 * The small player-facing routes (T-0567): the site banner, feedback,
 * email unsubscribe, the build version and Combine theme completions. The
 * handlers live in src/api and the Next route files re-export them.
 *
 * Next proxies these paths here when SERVER_ORIGIN is set: keep
 * PROXIED_SOURCES (../proxied.ts) in step with MISC_ROUTES.
 */

import { Hono } from "hono";
import { mountWith405, type RouteTable } from "./mount";
import * as bannersActive from "@/api/banners/active";
import * as feedback from "@/api/feedback";
import * as forgeProgress from "@/api/forge/progress";
import * as themeCompletion from "@/api/me/combine/theme-completion";
import * as unsubscribe from "@/api/notifications/unsubscribe";
import * as version from "@/api/version";

export const MISC_ROUTES: RouteTable = [
  ["/api/banners/active", bannersActive], // GET
  ["/api/feedback", feedback], // POST
  ["/api/forge/progress", forgeProgress], // GET, POST (T-0828)
  ["/api/me/combine/theme-completion", themeCompletion], // GET, POST
  ["/api/notifications/unsubscribe", unsubscribe], // POST
  ["/api/version", version], // GET
];

export const miscRoutes = mountWith405(new Hono(), MISC_ROUTES);
