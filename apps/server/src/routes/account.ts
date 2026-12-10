/**
 * The account API (/api/account/*): the Collections and Run history pages
 * as data (T-0560), and the rest of the group (T-0567): account delete,
 * handle, notification settings, stats, timezone. The handlers live in
 * src/api/account(.ts) and the Next route files re-export them; each reads
 * the session from the request's own headers and answers 401 signed out.
 *
 * Next proxies these paths here when SERVER_ORIGIN is set: keep
 * PROXIED_SOURCES (../proxied.ts) in step with ACCOUNT_ROUTES.
 */

import { Hono } from "hono";
import { mountWith405, type RouteTable } from "./mount";
import * as account from "@/api/account";
import * as accountCollections from "@/api/account/collections";
import * as accountCombine from "@/api/account/combine";
import * as accountHandle from "@/api/account/handle";
import * as accountNotifications from "@/api/account/notifications";
import * as accountStats from "@/api/account/stats";
import * as accountTimezone from "@/api/account/timezone";

export const ACCOUNT_ROUTES: RouteTable = [
  ["/api/account", account], // DELETE
  ["/api/account/collections", accountCollections], // GET
  ["/api/account/combine", accountCombine], // GET
  ["/api/account/handle", accountHandle], // POST, PATCH
  ["/api/account/notifications", accountNotifications], // GET, PUT
  ["/api/account/stats", accountStats], // GET
  ["/api/account/timezone", accountTimezone], // POST
];

export const accountRoutes = mountWith405(new Hono(), ACCOUNT_ROUTES);
