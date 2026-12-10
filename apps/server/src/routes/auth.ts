/**
 * Sign-in (T-0567): Better Auth's handler (/api/auth/*), the invite-gated
 * sign-in code request (T-0577), the two dev-only sign-ins and the dev
 * account list. They move together: the request route stashes invite codes
 * and guest ids in this process's memory for the user-create hook that runs
 * in Better Auth's handler. The handlers live in src/api/{auth,sign-in,dev}
 * and the Next route files re-export them.
 *
 * Next proxies these paths here when SERVER_ORIGIN is set: keep
 * PROXIED_SOURCES (../proxied.ts) in step with AUTH_ROUTES.
 */

import { Hono } from "hono";
import { mountWith405, type RouteTable } from "./mount";
import * as betterAuth from "@/api/auth/[...all]";
import * as devLogin from "@/api/dev/login";
import * as devSignIn from "@/api/dev/sign-in";
import * as devUsers from "@/api/dev/users";
import * as signInRequest from "@/api/sign-in/request";

/** Better Auth's catch-all. Hono's `*` is Next's `[...all]`; PROXIED_SOURCES
 *  lists it as `/api/auth/:path*`. */
export const AUTH_HANDLER_PATH = "/api/auth/*";

export const AUTH_ROUTES: RouteTable = [
  [AUTH_HANDLER_PATH, betterAuth], // GET, POST
  ["/api/sign-in/request", signInRequest], // POST
  ["/api/dev/login", devLogin], // POST
  ["/api/dev/sign-in", devSignIn], // POST
  ["/api/dev/users", devUsers], // GET (T-0577)
];

export const authRoutes = mountWith405(new Hono(), AUTH_ROUTES);
