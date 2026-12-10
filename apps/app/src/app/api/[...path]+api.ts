/**
 * Web dev proxy: forwards /api/* to the Next app so the browser build has
 * no cross-origin calls. Native builds call the API directly (src/lib/api.ts)
 * and never hit this route. Goes away when the API moves to apps/server
 * (runbook Phase 2) behind the same origin.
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
  return new Response(await res.arrayBuffer(), { status: res.status, headers: out });
}

export const GET = forward;
export const POST = forward;
