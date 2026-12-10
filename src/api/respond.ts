/**
 * A JSON response, the same as NextResponse.json gives (body, status,
 * `content-type: application/json`), built from the web Response alone so
 * the route handlers shared by Next and apps/server (src/api/*.ts, T-0548)
 * don't import Next.
 */
export function json(body: unknown, status = 200, headers?: HeadersInit): Response {
  return Response.json(body, { status, headers });
}

/** Search params of a request, for handlers that take a plain Request. */
export function queryOf(req: Request): URLSearchParams {
  return new URL(req.url).searchParams;
}

/**
 * A plain-text response with the content type spelled as undici's default
 * (`text/plain;charset=UTF-8`, what Next sends for `new NextResponse("…")`).
 * @hono/node-server's Response would otherwise write `text/plain;
 * charset=UTF-8`, so the same handler would differ by a space (T-0567).
 */
export function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain;charset=UTF-8" } });
}
