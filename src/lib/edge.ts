/**
 * Which edge sits in front of the servers (T-0625), from `EDGE`:
 *
 * - `cloudflare` (default): Cloudflare proxies madeof.app. Requests must carry
 *   the origin-lock header, and the client IP is `CF-Connecting-IP`.
 * - `railway`: the Cloudflare proxy is off (DNS only) and Railway's edge
 *   receives requests directly. There is no origin lock (neither service has
 *   a Railway domain, so madeof.app is the only way in) and the client IP is
 *   `X-Real-IP`, which Railway's edge sets. `CF-Connecting-IP` is then
 *   client-forgeable and is never read.
 *
 * See docs/runbooks/11_12_2026-CLOUDFLARE-PROXY-OFF.md, rollback included.
 */

export type Edge = "cloudflare" | "railway";

export function edge(env: Record<string, string | undefined> = process.env): Edge {
  return env.EDGE === "railway" ? "railway" : "cloudflare";
}

/** The request header holding the client IP, set by the edge in front. */
export function clientIpHeader(env: Record<string, string | undefined> = process.env): string {
  return edge(env) === "railway" ? "x-real-ip" : "cf-connecting-ip";
}
