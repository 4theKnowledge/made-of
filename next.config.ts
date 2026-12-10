import type { NextConfig } from "next";
import { PROXIED_SOURCES } from "./apps/server/src/proxied";

const isProd = process.env.NODE_ENV === "production";

/**
 * Baseline security headers (security audit M3). Cloudflare sits in front,
 * but these are defence-in-depth if it's ever bypassed (ORIGIN_LOCK_DISABLED).
 *
 * The enforced CSP only carries directives that can't break rendering
 * (framing, plugins, <base>, form targets). The full resource policy ships
 * as Report-Only first: Next's App Router hydrates with inline scripts and the
 * app uses inline styles, so promote it to enforcing only after a clean
 * browser-console check in production.
 */
const enforcedCsp = [
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const reportOnlyCsp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"} https://*.posthog.com`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  `connect-src 'self' https://*.posthog.com${isProd ? "" : " ws: wss:"}`,
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: enforcedCsp },
  { key: "Content-Security-Policy-Report-Only", value: reportOnlyCsp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  // No includeSubDomains/preload: other subdomains aren't ours to pin.
  ...(isProd
    ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]
    : []),
];

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source (T-0538).
  transpilePackages: ["@made-of/contract", "@made-of/core"],
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  // typedRoutes stayed experimental in Next 15 and makes dynamic `/[slug]`
  // links painful; the extra safety isn't worth it at this phase.
  experimental: {
    // The rewrite proxy to apps/server (SERVER_ORIGIN, below) cuts requests
    // off at 30 s by default. The daily schedule extend (cron and admin
    // regenerate) can wait minutes on a difficulty measurement, so allow
    // what the cron allows (--max-time 300; T-0568).
    proxyTimeout: 300_000,
  },
  // PostHog uses a reverse-proxy under /ingest so ad-blockers don't swallow
  // analytics and the host isn't baked into the client bundle.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    const host = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";
    const assetHost = host.replace("us.i.posthog.com", "us-assets.i.posthog.com");
    const posthog = [
      { source: "/ingest/static/:path*", destination: `${assetHost}/static/:path*` },
      { source: "/ingest/:path*", destination: `${host}/:path*` },
    ];
    // Route groups that moved to apps/server (T-0540, T-0548, T-0553) are proxied to it when
    // SERVER_ORIGIN is set. `beforeFiles`, so the proxy wins over the Next
    // handlers still in src/app/api, which keep serving those paths when it
    // isn't set (production today). Middleware still runs first. Rewrites
    // are fixed when the config loads: at `next dev` start, or at build time
    // for `next build`, so production needs SERVER_ORIGIN as a build arg.
    const serverOrigin = process.env.SERVER_ORIGIN?.replace(/\/$/, "");
    if (!serverOrigin) return posthog;
    return {
      beforeFiles: PROXIED_SOURCES.map((source) => ({
        source,
        destination: `${serverOrigin}${source}`,
      })),
      afterFiles: posthog,
      fallback: [],
    };
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async redirects() {
    return [
      { source: "/scratch", destination: "/craft", permanent: true },
      { source: "/daily", destination: "/link", permanent: true },
    ];
  },
};

export default nextConfig;
