/**
 * Dev proxy: forwards /api/* to the Next app. The web build calls it on the
 * same origin (no CORS); Expo Go calls it on the Metro host, so a phone only
 * has to reach Metro (LAN or tunnel), not the API's port. See src/lib/api.ts.
 * Replaced by the real API origin once apps/server exists (Phase 2).
 */
const MOVE_ROUTE = /^\/api\/combine\/runs\/[0-9a-f-]{36}\/(move|item|book)$/i;
/** The guided tutorial's replay (T-0557), dev-gated the same way. */
const TUTORIAL_ROUTE = /^\/api\/combine\/tutorial$/;
const ORIGIN = (process.env.API_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');

async function forward(req: Request): Promise<Response> {
  const src = new URL(req.url);
  const target = `${ORIGIN}${src.pathname}${src.search}`;
  const headers = new Headers();
  for (const name of ['accept', 'content-type', 'cookie', 'authorization']) {
    const v = req.headers.get(name);
    if (v) headers.set(name, v);
  }
  // Native clients also send their cookies as x-cookie, since a hand-set
  // Cookie header can be dropped on the device (see src/lib/cookies.ts).
  const xCookie = req.headers.get('x-cookie');
  if (xCookie && !headers.get('cookie')) headers.set('cookie', xCookie);
  // Better Auth refuses a cookie-carrying POST without an Origin (CSRF), and
  // native fetch sends none, so sign-out answered 403. The proxy speaks for
  // the app as the API's own origin, on auth routes only (T-0559). Phase 3's
  // @better-auth/expo replaces this with its expo-origin handshake.
  if (src.pathname.startsWith('/api/auth/') && req.method !== 'GET') headers.set('origin', ORIGIN);
  // Combine's per-move endpoint is dev-gated on the server (T-0528). The
  // proxy holds the key (DEV_LOGIN_KEY in Metro's env), so it never reaches
  // the bundle, and adds it for those routes only (T-0547; item and book,
  // the detail card and collection, T-0557).
  // The app's one-tap Dev sign in (T-0577) lists the dev accounts from a
  // route behind the dev-login key; the key stays here, never in the bundle.
  if (src.pathname === '/api/dev/users') {
    const key = process.env.DEV_LOGIN_KEY;
    if (key) headers.set('authorization', `Bearer ${key}`);
  }
  if (MOVE_ROUTE.test(src.pathname) || TUTORIAL_ROUTE.test(src.pathname)) {
    const key = process.env.DEV_LOGIN_KEY;
    if (key) headers.set('x-dev-key', key);
    headers.set('x-move-bundle-cache', '1');
  }
  const res = await fetch(target, {
    method: req.method,
    headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : (await req.text()) || undefined,
    redirect: 'manual',
  });
  const out = new Headers();
  for (const name of ['content-type', 'cache-control', 'retry-after']) {
    const v = res.headers.get(name);
    if (v) out.set(name, v);
  }
  // Session cookies (Better Auth) come back on sign-in; without these the
  // web build and the native cookie jar never see them. Guests get none.
  const cookies = res.headers.getSetCookie();
  for (const cookie of cookies) out.append('set-cookie', cookie);
  // React Native can fold or hide Set-Cookie; lib/cookies.ts reads this copy.
  if (cookies.length) out.set('x-set-cookie', JSON.stringify(cookies));
  return new Response(await res.arrayBuffer(), { status: res.status, headers: out });
}

export const GET = forward;
export const POST = forward;
// Account settings: handle reroll (PATCH), notifications (PUT), delete (DELETE).
export const PUT = forward;
export const PATCH = forward;
export const DELETE = forward;
