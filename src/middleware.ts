import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { SHARE_PATH, hasShareResult, pickShareParams } from "@made-of/core/combine/share-card";
import {
  isCrossOriginWrite,
  isStealthPublic,
  originLockRejection,
  stealthModeOn,
  stealthSignInTarget,
} from "@/lib/request-rules";

/**
 * Next's request gates. The rules themselves (origin lock, CSRF Origin
 * check, stealth allowlist) live in src/lib/request-rules.ts, shared with
 * apps/server (T-0540), so both entry points enforce the same thing.
 */
export function middleware(req: NextRequest) {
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

  // Stealth gate: when STEALTH_MODE=1, require a session cookie for every
  // route except the sign-in flow and a short allowlist. We only check the
  // cookie's presence here (middleware runs on the Edge, no DB); the real
  // session is still validated server-side by getSession() wherever it
  // matters. Flip STEALTH_MODE off to open the site publicly.
  if (stealthModeOn() && !isStealthPublic(pathname)) {
    const hasSession = getSessionCookie(req, { cookiePrefix: "madeof" });
    if (!hasSession) {
      const target = new URL(stealthSignInTarget(pathname, req.nextUrl.search), req.nextUrl);
      const url = req.nextUrl.clone();
      url.pathname = target.pathname;
      url.search = target.search;
      return NextResponse.redirect(url);
    }
  }

  return NextResponse.next();
}

export const config = {
  // Health check is unlocked so Railway can reach it from inside the private
  // network without the Cloudflare header.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/health).*)"],
};
