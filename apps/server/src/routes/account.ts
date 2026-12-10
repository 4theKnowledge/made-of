/**
 * Account pages as data (T-0560): the Collections and Run history pages the
 * app renders. Only these two account routes live here so far; the rest of
 * /api/account/* stays on Next until its group moves. The handlers live in
 * src/api/account and the Next route files re-export them; each reads the
 * session from the request's own headers and answers 401 signed out.
 *
 * Next proxies these paths here when SERVER_ORIGIN is set: keep
 * PROXIED_SOURCES (../proxied.ts) in step with ACCOUNT_ROUTES.
 */

import { Hono } from "hono";
import { mount, type RouteTable } from "./mount";
import * as accountCollections from "@/api/account/collections";
import * as accountCombine from "@/api/account/combine";

export const ACCOUNT_ROUTES: RouteTable = [
  ["/api/account/collections", accountCollections], // GET
  ["/api/account/combine", accountCombine], // GET
];

export const accountRoutes = mount(new Hono(), ACCOUNT_ROUTES);
