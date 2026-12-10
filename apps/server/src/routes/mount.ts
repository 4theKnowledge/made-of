/**
 * Mounting Next-shaped route modules on Hono (T-0553). The admin and
 * internal handlers in src/api/{admin,internal} keep the Next route
 * signature, `(req, { params })` with `params` a promise, so the Next route
 * files can re-export them as they are; this adapts Hono's request to it.
 */

import type { Hono } from "hono";

export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type Method = (typeof METHODS)[number];

/** Route params arrive as a promise, as Next 15 passes them. */
export type RouteContext = { params: Promise<any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Handler = (req: Request, ctx: RouteContext) => Promise<Response>;

/** A handler module: some of GET, POST, PUT, PATCH, DELETE. */
export type RouteModule = Partial<Record<Method, Handler>> & Record<string, unknown>;

/** `[path in Hono/Next-rewrite syntax, module]` pairs. */
export type RouteTable = readonly (readonly [string, RouteModule])[];

/** The methods a module serves. */
export const methodsOf = (mod: RouteModule): Method[] =>
  METHODS.filter((m) => typeof mod[m] === "function");

/** Register every method of every module in the table on `app`. */
export function mount(app: Hono, table: RouteTable): Hono {
  for (const [path, mod] of table) {
    for (const method of methodsOf(mod)) {
      const handler = mod[method] as Handler;
      app.on(method, path, (c) => handler(c.req.raw, { params: Promise.resolve(c.req.param()) }));
    }
  }
  return app;
}
