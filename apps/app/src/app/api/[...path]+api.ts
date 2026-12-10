/**
 * Dev proxy: forwards /api/* to the Next app. The web build calls it on the
 * same origin (no CORS); Expo Go calls it on the Metro host, so a phone only
 * has to reach Metro (LAN or tunnel), not the API's port. See src/lib/api.ts.
 * Replaced by the real API origin once apps/server exists (Phase 2).
 */
const MOVE_ROUTE = /^\/api\/combine\/runs\/[0-9a-f-]{36}\/move$/i;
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
  // Combine's per-move endpoint is dev-gated on the server (T-0528). The
  // proxy holds the key (DEV_LOGIN_KEY in Metro's env), so it never reaches
  // the bundle, and adds it for that one route only (T-0547).
  if (MOVE_ROUTE.test(src.pathname)) {
    const key = process.env.DEV_LOGIN_KEY;
    if (key) headers.set('x-dev-key', key);
    headers.set('x-move-bundle-cache', '1');
  }
  const res = await fetch(target, {
    method: req.method,
    headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.text(),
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
