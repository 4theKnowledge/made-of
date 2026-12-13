import type { BetterAuthOptions } from "better-auth";

/**
 * Better Auth's built-in rate limiter (on in production), minus
 * get-session (T-0714).
 *
 * In stealth mode Next's middleware asks /api/auth/get-session over HTTP
 * for every gated request, with the visitor's IP (src/middleware.ts
 * fetchSession). The limiter counts per IP and path, allows 100, and only
 * resets after 10 s with no request, so steady play passed 100 and every
 * request for the next ~10 s got a 429, which the gate reads as signed out
 * (a 401 the app showed as "Couldn't reach the server"). Phones on one
 * Wi-Fi share the count.
 *
 * get-session only reads the caller's own session (one indexed lookup) and
 * the routes it gates keep their own limits (src/api/rate-limit.ts), so it
 * is exempt. Sign-in, sign-up and the code request keep Better Auth's
 * stricter defaults.
 */
export const AUTH_RATE_LIMIT = {
  customRules: { "/get-session": false },
} satisfies BetterAuthOptions["rateLimit"];
