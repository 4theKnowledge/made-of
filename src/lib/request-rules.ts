/**
 * The request gates every public entry point applies: origin lock, the CSRF
 * Origin check on writes, and the stealth-mode allowlist. Framework-free
 * (web `Headers` only, Edge-safe) so Next's middleware (src/middleware.ts)
 * and apps/server enforce the same rules from one copy (T-0540).
 */

import { SHARE_PATH } from "@made-of/core/combine/share-card";
import { edge } from "@/lib/edge";
import { isProduction } from "@/lib/runtime";

/**
 * Origin lock: Cloudflare adds the `x-origin-lock` header to every proxied
 * request through a Transform Rule. If a request reaches us without that
 * header, it skipped Cloudflare (hit the Railway domain directly) and is
 * rejected.
 */
export const ORIGIN_LOCK_HEADER = "x-origin-lock";

// Logged once per process so a forgotten ORIGIN_LOCK_DISABLED=1 is visible in
// the Railway logs (security audit L5).
let warnedOriginLockDisabled = false;

/**
 * Origin lock (production only): every request must carry Cloudflare's
 * secret header, or it gets a 404. Runs before anything else, so a request
 * that skipped Cloudflare learns nothing, not even a stealth redirect
 * (T-0530). Returns the response to send (status and text body), or null to
 * carry on. The lock is bypassed when NODE_ENV !== "production" so local
 * development works without configuring the secret.
 */
export function originLockRejection(
  headers: Headers,
): { status: 404 | 503; body: string } | null {
  if (!isProduction()) return null;

  // Cloudflare proxy off (T-0625): Railway's edge is in front, no lock to
  // check, and the client IP comes from X-Real-IP, so nothing is forgeable.
  if (edge() === "railway") return null;

  // Explicit kill switch: used while Cloudflare isn't yet in front of the
  // Railway domain. Without this, the service is unreachable from a browser
  // because every request lacks the Cloudflare-injected header. Remove the
  // env var once Cloudflare is live.
  // Pre-cutover only: while it's set, the Railway origin is reachable directly
  // and `cf-connecting-ip` (used by visitorKey) is client-forgeable.
  if (process.env.ORIGIN_LOCK_DISABLED === "1") {
    if (!warnedOriginLockDisabled) {
      warnedOriginLockDisabled = true;
      console.warn(
        "[security] ORIGIN_LOCK_DISABLED=1: origin lock is OFF. The origin is reachable without Cloudflare and CF-Connecting-IP is forgeable. Unset it once Cloudflare is in front.",
      );
    }
    return null;
  }

  const expected = process.env.ORIGIN_LOCK_SECRET;
  if (!expected) {
    // Fail closed: if the secret is missing in production, something is
    // misconfigured. Return 503 so a monitor notices rather than silently
    // letting bots in.
    return { status: 503, body: "Origin lock not configured" };
  }

  if (headers.get(ORIGIN_LOCK_HEADER) !== expected) {
    return { status: 404, body: "Not found" };
  }
  return null;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence-in-depth for state-changing API calls (security audit L3).
 * SameSite=Lax session cookies already stop cross-site POSTs carrying the
 * session; this also rejects any browser request whose `Origin` names a
 * different host, so a future CORS or SameSite regression can't open a hole.
 * Requests with no Origin (server-to-server, curl, cron) pass: browsers
 * always send Origin on cross-origin non-GET requests. Better Auth runs its
 * own origin check on /api/auth.
 */
export function isCrossOriginWrite(
  method: string,
  pathname: string,
  headers: Headers,
): boolean {
  if (SAFE_METHODS.has(method)) return false;
  if (!pathname.startsWith("/api/") || pathname.startsWith("/api/auth/")) {
    return false;
  }
  const origin = headers.get("origin");
  if (!origin) return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return true; // "null" or garbage Origin: opaque, reject.
  }
  const allowed = new Set<string>();
  for (const h of [headers.get("host"), headers.get("x-forwarded-host")]) {
    if (h) allowed.add(h.split(",")[0].trim());
  }
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (site) {
    try {
      allowed.add(new URL(site).host);
    } catch {
      // ignore malformed config
    }
  }
  return !allowed.has(originHost);
}

// Routes reachable without a session when STEALTH_MODE=1. Everything else
// is bounced to /sign-in. Auth endpoints must stay open so the sign-in code
// round-trip works; terms/privacy stay open because the sign-in form links
// to them.
const STEALTH_PUBLIC_PREFIXES = [
  "/sign-in",
  "/api/sign-in",
  "/api/auth",
  "/api/dev/sign-in",
  "/api/dev/login",
  "/api/dev/users",
  "/api/health",
  // What the app draws before and around its sign-in sheet (T-0599, user's
  // call 11 Dec 2026): item and kind pictograms (live snapshot only), the
  // site banner, and the version check.
  "/api/pictograms",
  "/api/banners/active",
  "/api/version",
  "/terms",
  "/privacy",
  "/favicon.ico",
  "/icon",
  "/apple-icon",
  "/email",
  // Reached from reminder emails by people who may not be signed in
  // (T-0430, T-0431), and by the hourly cron (secret-gated).
  "/notifications/unsubscribe",
  "/api/notifications/unsubscribe",
  "/combine/daily-card",
  "/api/internal",
  // Shared Combine results (T-0448): link-preview bots and signed-out
  // friends need the card. Both render from the query string only.
  SHARE_PATH,
  "/combine/og",
  // Shared Link results (T-0474), same rules.
  "/link/s",
  "/link/og",
];

export function isStealthPublic(pathname: string): boolean {
  return (
    STEALTH_PUBLIC_PREFIXES.some(
      (p) => pathname === p || pathname.startsWith(`${p}/`) || pathname.startsWith(`${p}.`),
    ) || isItemOgImagePath(pathname)
  );
}

/**
 * An admin API token request (T-0690, KB playbook 4.4): a `Bearer mo_kb_…`
 * header on an /api/admin/ path. The stealth gate lets it through to the
 * route without a session cookie; the route's admin gate is the real check
 * (src/lib/admin-guard.ts, src/lib/admin-tokens.ts). A shape test only, so
 * it is safe on the Edge.
 */
export function isAdminTokenRequest(pathname: string, headers: Headers): boolean {
  if (!pathname.startsWith("/api/admin/")) return false;
  return /^Bearer\s+mo_kb_[A-Za-z0-9_-]{20,100}$/.test(headers.get("authorization")?.trim() ?? "");
}

// One path segment: what a slug can be. No slashes, no dot-segments.
const SLUG = "[^/.][^/]*";
const ITEM_PAGE_RE = new RegExp(`^/i/(${SLUG})$`);
const ITEM_OG_IMAGE_RE = new RegExp(`^/i/${SLUG}/opengraph-image$`);

/**
 * An item page's Open Graph image, /i/<slug>/opengraph-image (T-0592). An
 * exact path shape, not an /i prefix: chat apps fetch it to unfurl a shared
 * item link, and the image route renders only live, non-canary items.
 */
export function isItemOgImagePath(pathname: string): boolean {
  return ITEM_OG_IMAGE_RE.test(pathname);
}

/**
 * The slug of an item page path, /i/<slug>, or null for anything else
 * (T-0592). Stealth mode serves signed-out visitors a preview stub there.
 */
export function itemPageSlug(pathname: string): string | null {
  const m = ITEM_PAGE_RE.exec(pathname);
  return m ? m[1] : null;
}

/** Where the stealth preview stub for an item lives: Next's middleware
 *  rewrites a signed-out /i/<slug> here (T-0592). */
export function itemPreviewPath(slug: string): string {
  return `/i/${slug}/preview`;
}

/**
 * Whether a get-session answer is a full account: a session whose user is
 * not anonymous (T-0577). Stealth mode lets only these through, so an
 * anonymous account (anyone can make one) never opens the site.
 */
export function isFullSession(session: unknown): boolean {
  const user = (session as { user?: { isAnonymous?: boolean | null } } | null)?.user;
  return !!user && !user.isAnonymous;
}

/** How the stealth gate's session check went for a request carrying a cookie. */
export type StealthCheck =
  | { kind: "status"; status: number }
  | { kind: "threw"; name: string }
  | { kind: "session"; session: unknown };

/**
 * The log line for a stealth refusal of a request that carried a session
 * cookie (T-0715), or null when there's nothing to look into. The gate fails
 * closed, so a broken check (a 429 from get-session, T-0714; a database
 * error) used to look exactly like a signed-out visitor, with no trace.
 * Anonymous sessions are expected to be refused and stay quiet. Only the
 * method, path and outcome are logged: never the cookie, IP or user.
 */
export function stealthRefusalNote(method: string, pathname: string, check: StealthCheck): string | null {
  const what =
    check.kind === "status"
      ? `get-session answered ${check.status}`
      : check.kind === "threw"
        ? `get-session threw ${check.name}`
        : isFullSession(check.session)
          ? null
          : (check.session as { user?: unknown } | null)?.user
            ? null
            : "the cookie's session is gone (expired or signed out)";
  return what ? `[stealth-gate] refused ${method} ${pathname}: ${what}` : null;
}

/**
 * What a signed-out stealth request to the API gets: a JSON 401, not a
 * redirect to the sign-in page. A client that follows the redirect reads the
 * HTML page as data; the TestFlight app crashed on exactly that (T-0595).
 */
export const STEALTH_API_DENIED = { error: "sign_in_required" } as const;

/** Stealth mode is on: every non-public route needs a full session. */
export function stealthModeOn(): boolean {
  return process.env.STEALTH_MODE === "1";
}

/**
 * Where a signed-out stealth visitor goes: /sign-in, coming back here after
 * signing in (sign-in validates it with safeNext). Skip the return for the
 * API and for the home page. Returns path + query, relative to the site.
 */
export function stealthSignInTarget(pathname: string, search: string): string {
  if (pathname === "/" || pathname.startsWith("/api/")) return "/sign-in";
  return `/sign-in?${new URLSearchParams({ next: pathname + search })}`;
}
