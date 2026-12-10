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
  /**
   * `"web"`: only the website calls it, and it keeps the web's raw item
   * UUIDs (the web's local Combine reducer works on them). The app never
   * calls these; they change or retire with the web in Phase 7. See the id
   * scheme in `common.ts` (T-0578).
   */
  client?: "web";
  notes?: string;
}

/** Keyed `"<METHOD> /api/<path as in src/app/api, [params] kept>"`. */
export type RouteMap = Record<`${Method} /api/${string}`, RouteContract>;
