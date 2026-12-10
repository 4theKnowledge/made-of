import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { SHARE_PATH, hasShareResult, pickShareParams } from "@/combine/share-card";

/**
 * Origin lock: Cloudflare adds the `x-origin-lock` header to every proxied
 * request through a Transform Rule. If a request reaches us without that
 * header, it skipped Cloudflare (hit the Railway domain directly) and is
 * rejected.
 *
 * The lock is bypassed when NODE_ENV !== "production" so local development
 * works without configuring the secret.
 */

const HEADER = "x-origin-lock";

// Logged once per process so a forgotten ORIGIN_LOCK_DISABLED=1 is visible in
// the Railway logs (security audit L5).
let warnedOriginLockDisabled = false;

// Routes reachable without a session when STEALTH_MODE=1. Everything else
// is bounced to /sign-in. Auth endpoints must stay open so the magic link
// round-trip works; terms/privacy stay open because the sign-in form links
// to them.
const STEALTH_PUBLIC_PREFIXES = [
  "/sign-in",
  "/api/sign-in",
  "/api/auth",
  "/api/dev/sign-in",
  "/api/dev/login",
  "/api/health",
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

function isStealthPublic(pathname: string): boolean {
  return STEALTH_PUBLIC_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`) || pathname.startsWith(`${p}.`),
  );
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
function isCrossOriginWrite(req: NextRequest): boolean {
  if (SAFE_METHODS.has(req.method)) return false;
  const { pathname } = req.nextUrl;
  if (!pathname.startsWith("/api/") || pathname.startsWith("/api/auth/")) {
    return false;
  }
  const origin = req.headers.get("origin");
  if (!origin) return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return true; // "null" or garbage Origin: opaque, reject.
  }
  const allowed = new Set<string>();
  for (const h of [req.headers.get("host"), req.headers.get("x-forwarded-host")]) {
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

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  const locked = originLock(req);
  if (locked) return locked;

  if (isCrossOriginWrite(req)) {
    return NextResponse.json({ error: "cross_origin" }, { status: 403 });
  }

  // Share links from before T-0448 pointed at /combine itself, whose `t`
  // and `m` params mean theme and mode, not turns and made. Send them to
  // the share page so they preview and open as a result card.
  if (pathname === "/combine" && hasShareResult(req.nextUrl.searchParams)) {
    const url = req.nextUrl.clone();
    url.pathname = SHARE_PATH;
    url.search = pickShareParams(req.nextUrl.searchParams).toString();
    return NextResponse.redirect(url, 308);
  }

  // Stealth gate: when STEALTH_MODE=1, require a session cookie for every
  // route except the sign-in flow and a short allowlist. We only check the
  // cookie's presence here (middleware runs on the Edge, no DB); the real
  // session is still validated server-side by getSession() wherever it
  // matters. Flip STEALTH_MODE off to open the site publicly.
  if (process.env.STEALTH_MODE === "1" && !isStealthPublic(pathname)) {
    const hasSession = getSessionCookie(req, { cookiePrefix: "madeof" });
    if (!hasSession) {
      const url = req.nextUrl.clone();
      url.pathname = "/sign-in";
      // Come back here after signing in (sign-in validates it with
      // safeNext). Skip it for the API and for the home page.
      const back = pathname + req.nextUrl.search;
      url.search =
        pathname === "/" || pathname.startsWith("/api/")
          ? ""
          : `?${new URLSearchParams({ next: back })}`;
      return NextResponse.redirect(url);
    }
  }

  return NextResponse.next();
}

/**
 * Origin lock (production only): every request must carry Cloudflare's
 * secret header, or it gets a 404. Runs before anything else, so a request
 * that skipped Cloudflare learns nothing, not even a stealth redirect
 * (T-0530). Returns a response to send, or null to carry on.
 */
function originLock(req: NextRequest): NextResponse | null {
  if (process.env.NODE_ENV !== "production") return null;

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
    return new NextResponse("Origin lock not configured", { status: 503 });
  }

  const got = req.headers.get(HEADER);
  if (got !== expected) {
    return new NextResponse("Not found", { status: 404 });
  }
  return null;
}


export const config = {
  // Health check is unlocked so Railway can reach it from inside the private
  // network without the Cloudflare header.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/health).*)"],
};
