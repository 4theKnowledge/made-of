/**
 * Cron endpoints (T-0553): the Railway cron services curl these on the
 * public URL with `x-cron-secret: $CRON_SECRET`, so the paths, the secret
 * gate and the responses are the Next ones exactly; the handlers live in
 * src/api/internal and the Next route files re-export them. The jobs
 * themselves take their Postgres advisory locks inside the functions they
 * call, wherever the request lands.
 *
 * Next proxies these paths here when SERVER_ORIGIN is set: keep
 * PROXIED_SOURCES (../proxied.ts) in step with INTERNAL_ROUTES.
 */

import { Hono } from "hono";
import { mount, type RouteTable } from "./mount";
import * as internalAccountsAnonCleanup from "@/api/internal/accounts/anon-cleanup";
import * as internalCombineDailiesExtend from "@/api/internal/combine-dailies/extend";
import * as internalNotificationsDailyReminder from "@/api/internal/notifications/daily-reminder";

export const INTERNAL_ROUTES: RouteTable = [
  ["/api/internal/accounts/anon-cleanup", internalAccountsAnonCleanup], // POST
  ["/api/internal/combine-dailies/extend", internalCombineDailiesExtend], // POST
  ["/api/internal/notifications/daily-reminder", internalNotificationsDailyReminder], // POST
];

export const internalRoutes = mount(new Hono(), INTERNAL_ROUTES);
