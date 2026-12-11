/**
 * Request gates, in the order Next's middleware applies them (src/middleware.ts),
 * from the same rules (src/lib/request-rules.ts): origin lock, CSRF Origin
 * check on writes, stealth mode. Plus the baseline security headers
 * next.config.ts sets, trimmed to what a JSON API needs.
 */

import type { MiddlewareHandler } from "hono";
import { getSessionCookie } from "better-auth/cookies";
import { getAuth } from "@/lib/auth";
import {
  isCrossOriginWrite,
  isFullSession,
  isStealthPublic,
  originLockRejection,
  stealthModeOn,
  STEALTH_API_DENIED,
  stealthSignInTarget,
} from "@/lib/request-rules";
import { isProduction } from "@/lib/runtime";

/** Next's matcher skips the health check (and static assets, which the
 *  server has none of), so Railway can probe it without the CF header. */
const isUngated = (pathname: string) => pathname.startsWith("/api/health");

export const gates: MiddlewareHandler = async (c, next) => {
  const url = new URL(c.req.url);
  const { pathname } = url;
  if (isUngated(pathname)) return next();
  const headers = c.req.raw.headers;

  const locked = originLockRejection(headers);
  if (locked) return c.text(locked.body, locked.status);

  if (isCrossOriginWrite(c.req.method, pathname, headers)) {
    return c.json({ error: "cross_origin" }, 403);
  }

  if (stealthModeOn() && !isStealthPublic(pathname)) {
    // Only a full, non-anonymous session counts (T-0577): anyone can make
    // an anonymous account, so it must not open the site.
    const session = getSessionCookie(headers, { cookiePrefix: "madeof" })
      ? await getAuth()
          .api.getSession({ headers })
          .catch(() => null)
      : null;
    if (!isFullSession(session)) {
      // Relative Location: when Next proxies to us its middleware has
      // already run this same gate, so this only fires on direct hits, and
      // the browser resolves it against whichever host it asked.
      if (pathname.startsWith("/api/")) return c.json(STEALTH_API_DENIED, 401);
      return c.redirect(stealthSignInTarget(pathname, url.search), 307);
    }
  }

  return next();
};

const isProd = isProduction();

/** The enforced half of next.config.ts's security headers. The Report-Only
 *  resource CSP is for HTML pages; the server sends JSON. */
export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  const h = c.res.headers;
  h.set(
    "Content-Security-Policy",
    "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
  );
  h.set("X-Frame-Options", "DENY");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  if (isProd) h.set("Strict-Transport-Security", "max-age=31536000");
};
