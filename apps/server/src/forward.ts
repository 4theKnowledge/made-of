/**
 * Fallback for paths the server doesn't serve yet: forward them to the Next
 * app at NEXT_ORIGIN (T-0540). While route groups move across one at a time
 * (runbook Phase 2c), this lets anything that talks to the server, the
 * contract and e2e suites included, see the whole API. Unset NEXT_ORIGIN
 * and unknown paths are a plain 404.
 *
 * Loops: Next proxies PROXIED_SOURCES here, and we forward everything else
 * there. A request we forwarded carries FORWARDED_HEADER; if it comes back
 * (a source listed for proxying that no server route serves), answer 404
 * instead of bouncing it again.
 */

import type { Context } from "hono";

export const FORWARDED_HEADER = "x-made-of-forwarded";

/** Hop-by-hop and length headers that must not cross the proxy. */
const DROP_REQUEST = ["host", "connection", "keep-alive", "content-length", "accept-encoding"];
const DROP_RESPONSE = ["connection", "keep-alive", "content-length", "content-encoding", "transfer-encoding"];

export function forwardTo(origin: string) {
  return async (c: Context): Promise<Response> => {
    if (c.req.header(FORWARDED_HEADER)) return c.json({ error: "not_found" }, 404);

    const src = new URL(c.req.url);
    const target = new URL(src.pathname + src.search, origin);
    const headers = new Headers(c.req.raw.headers);
    for (const h of DROP_REQUEST) headers.delete(h);
    headers.set(FORWARDED_HEADER, "1");
    if (!headers.has("x-forwarded-host")) headers.set("x-forwarded-host", src.host);
    if (!headers.has("x-forwarded-proto")) headers.set("x-forwarded-proto", src.protocol.replace(/:$/, ""));

    const method = c.req.method;
    const body = method === "GET" || method === "HEAD" ? undefined : await c.req.raw.arrayBuffer();
    const res = await fetch(target, { method, headers, body, redirect: "manual" });

    // fetch already decoded the body, so drop the encoding and length it
    // arrived with. Copying Headers keeps each Set-Cookie separate.
    const out = new Headers(res.headers);
    for (const h of DROP_RESPONSE) out.delete(h);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
  };
}
