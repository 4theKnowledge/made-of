import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { clientIpHeader } from "@/lib/edge";
import { SHARE_PATH, hasShareResult, pickShareParams } from "@made-of/core/combine/share-card";
import {
  isAdminTokenRequest,
  isCrossOriginWrite,
  isFullSession,
  isStealthPublic,
  itemPageSlug,
  itemPreviewPath,
  originLockRejection,
  stealthModeOn,
  stealthRefusalNote,
  STEALTH_API_DENIED,
  stealthSignInTarget,
  type StealthCheck,
} from "@/lib/request-rules";

/**
 * Next's request gates. The rules themselves (origin lock, CSRF Origin
 * check, stealth allowlist) live in src/lib/request-rules.ts, shared with
 * apps/server (T-0540), so both entry points enforce the same thing.
 */
export function middleware(req: NextRequest): NextResponse | Promise<NextResponse> {
  const { pathname } = req.nextUrl;

  // Origin lock first, so a request that skipped Cloudflare learns nothing,
  // not even a stealth redirect (T-0530).
  const locked = originLockRejection(req.headers);
  if (locked) return new NextResponse(locked.body, { status: locked.status });

  if (isCrossOriginWrite(req.method, pathname, req.headers)) {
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

  // Stealth gate: when STEALTH_MODE=1, every route except the sign-in flow
  // and a short allowlist needs a full session. No cookie: straight to
  // sign-in. A cookie: asked of Better Auth's get-session (no DB on the
  // Edge), and only a real, non-anonymous account counts (T-0577), since
  // anyone can make an anonymous one. Flip STEALTH_MODE off to open the site.
  // An admin token request (T-0690) goes to its route, whose admin gate
  // checks the token; it has no session cookie to show.
  if (stealthModeOn() && !isStealthPublic(pathname) && !isAdminTokenRequest(pathname, req.headers)) {
    const toSignIn = () => {
      if (pathname.startsWith("/api/")) return NextResponse.json(STEALTH_API_DENIED, { status: 401 });
      const target = new URL(stealthSignInTarget(pathname, req.nextUrl.search), req.nextUrl);
      const url = req.nextUrl.clone();
      url.pathname = target.pathname;
      url.search = target.search;
      return NextResponse.redirect(url);
    };
    // A shared item link (T-0592): signed-out visitors and link-preview bots
    // get a stub carrying only the item's title and preview image, with a
    // sign-in button. The real page stays behind sign-in.
    const slug = req.method === "GET" || req.method === "HEAD" ? itemPageSlug(pathname) : null;
    const notSignedIn = slug ? () => toItemPreview(req, slug) : toSignIn;
    if (!getSessionCookie(req, { cookiePrefix: "madeof" })) return notSignedIn();
    return fetchSession(req).then((check) => {
      if (check.kind === "session" && isFullSession(check.session)) return NextResponse.next();
      // A refused request that carried a cookie gets a log line (T-0715).
      const note = stealthRefusalNote(req.method, pathname, check);
      if (note) console.warn(note);
      return notSignedIn();
    });
  }

  return NextResponse.next();
}

export const config = {
  // Health check is unlocked so Railway can reach it from inside the private
  // network without the Cloudflare header.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/health).*)"],
};

/** Rewrite (not redirect) to the item's preview stub, keeping the URL the
 *  visitor shared. The stub itself sends anything not live to sign-in. */
function toItemPreview(req: NextRequest, slug: string): NextResponse {
  const url = req.nextUrl.clone();
  url.pathname = itemPreviewPath(slug);
  url.search = "";
  const res = NextResponse.rewrite(url);
  res.headers.set("x-robots-tag", "noindex");
  return res;
}

/**
 * The visitor's session from Better Auth's get-session, asked in-house:
 * apps/server when Next proxies auth to it, else this Next server. The
 * cookie, origin-lock header and client IP go along so the origin lock and
 * rate limits see the visitor. Any failure counts as no session (fails
 * closed), and comes back as what went wrong so the gate can log it
 * (T-0715). Only runs in stealth mode, for requests carrying a session cookie.
 */
async function fetchSession(req: NextRequest): Promise<StealthCheck> {
  const base = (process.env.SERVER_ORIGIN ?? `http://127.0.0.1:${process.env.PORT ?? 3000}`).replace(/\/$/, "");
  const headers = new Headers({ accept: "application/json" });
  for (const h of ["cookie", "x-origin-lock", clientIpHeader()]) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  try {
    const res = await fetch(`${base}/api/auth/get-session`, { headers, cache: "no-store" });
    if (!res.ok) return { kind: "status", status: res.status };
    return { kind: "session", session: await res.json() };
  } catch (e) {
    return { kind: "threw", name: e instanceof Error ? e.name : typeof e };
  }
}
