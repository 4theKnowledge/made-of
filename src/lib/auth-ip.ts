// Better Auth keys its rate limiter (and session IP tracking) on the client
// IP. Its default header, `x-forwarded-for`, arrives behind Cloudflare and
// Railway as a multi-hop chain, which Better Auth refuses to trust without
// `trustedProxies`; it then falls back to one shared bucket per path, so a
// single client can rate-limit sign-in for everyone.
//
// We trust only Cloudflare (see CLAUDE.md): requests without the origin-lock
// header are rejected, so `CF-Connecting-IP` can't be spoofed by going around
// Cloudflare. It is the same header `src/api/rate-limit.ts` keys on.
export const AUTH_IP_ADDRESS_HEADERS = ["cf-connecting-ip"];
