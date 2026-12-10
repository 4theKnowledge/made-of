import type { z } from "zod";

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * Who may call a route.
 * - `none`: same answer for everyone.
 * - `optional`: works signed out; a session adds or records more.
 * - `user`: 401 without a session.
 * - `player`: needs an identity, either a session or the anonymous player
 *   cookie (Combine runs); 401 with neither.
 * - `paid`: 402 without the entitlement.
 */
export type Auth = "none" | "optional" | "user" | "player" | "paid";

export interface RouteContract {
  auth: Auth;
  /** Search params. */
  query?: z.ZodType;
  /** JSON request body. */
  body?: z.ZodType;
  /** The 200 (or 201) JSON body. Absent for non-JSON responses (images). */
  response?: z.ZodType;
  /** Name of the limiter in `src/api/rate-limit.ts`, when the route has one. */
  limiter?: string;
  notes?: string;
}

/** Keyed `"<METHOD> /api/<path as in src/app/api, [params] kept>"`. */
export type RouteMap = Record<`${Method} /api/${string}`, RouteContract>;
