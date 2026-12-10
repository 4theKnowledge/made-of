/**
 * Dev proxy: forwards /api/* to the Next app. The web build calls it on the
 * same origin (no CORS); Expo Go calls it on the Metro host, so a phone only
 * has to reach Metro (LAN or tunnel), not the API's port. See src/lib/api.ts.
 * Replaced by the real API origin once apps/server exists (Phase 2).
 */
const ORIGIN = (process.env.API_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');

async function forward(req: Request): Promise<Response> {
  const src = new URL(req.url);
  const target = `${ORIGIN}${src.pathname}${src.search}`;
  const headers = new Headers();
  for (const name of ['accept', 'content-type', 'cookie', 'authorization']) {
    const v = req.headers.get(name);
    if (v) headers.set(name, v);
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
  for (const cookie of res.headers.getSetCookie()) out.append('set-cookie', cookie);
  return new Response(await res.arrayBuffer(), { status: res.status, headers: out });
}

export const GET = forward;
export const POST = forward;
