import { clientIpHeader } from "./edge";

// Better Auth keys its rate limiter (and session IP tracking) on the client
// IP. Its default header, `x-forwarded-for`, arrives behind Cloudflare and
// Railway as a multi-hop chain, which Better Auth refuses to trust without
// `trustedProxies`; it then falls back to one shared bucket per path, so a
// single client can rate-limit sign-in for everyone.
//
// We trust only the edge in front (see CLAUDE.md and src/lib/edge.ts):
// Cloudflare's `CF-Connecting-IP` behind the origin lock, or Railway's
// `X-Real-IP` with the proxy off. It is the same header
// `src/api/rate-limit.ts` keys on.
export function authIpAddressHeaders(env: Record<string, string | undefined> = process.env): string[] {
  return [clientIpHeader(env)];
}

export const AUTH_IP_ADDRESS_HEADERS = authIpAddressHeaders();
