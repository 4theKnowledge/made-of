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
