import type { NextConfig } from "next";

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
  transpilePackages: ["@made-of/contract"],
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  // typedRoutes stayed experimental in Next 15 and makes dynamic `/[slug]`
  // links painful; the extra safety isn't worth it at this phase.
  experimental: {},
  // PostHog uses a reverse-proxy under /ingest so ad-blockers don't swallow
  // analytics and the host isn't baked into the client bundle.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    const host = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";
    const assetHost = host.replace("us.i.posthog.com", "us-assets.i.posthog.com");
    return [
      { source: "/ingest/static/:path*", destination: `${assetHost}/static/:path*` },
      { source: "/ingest/:path*", destination: `${host}/:path*` },
    ];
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
