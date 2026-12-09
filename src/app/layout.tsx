import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Suspense } from "react";
import { PostHogProvider } from "@/components/analytics/PostHogProvider";
import { SiteBanner } from "@/components/common/SiteBanner";
import { VersionWatcher } from "@/components/common/VersionWatcher";
import { TimezoneSync } from "@/components/common/TimezoneSync";
import { resolveEnv } from "@/lib/analytics/env";
import { PictogramScript } from "@/pictograms/PictogramScript";

export const metadata: Metadata = {
  // Absolute base for og:image / twitter:image URLs. Without it Next falls
  // back to http://localhost:<PORT> off Vercel, and link previews (iMessage,
  // Slack, WhatsApp) can't fetch the image (T-0448).
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL || process.env.BETTER_AUTH_URL || "http://localhost:3000",
  ),
  title: "Made Of",
  description:
    "What is anything made of, traced back to the big bang, with sourced evidence for every link.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#101014",
};

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('madeof.theme');if(t==='light'||t==='dark'){document.documentElement.setAttribute('data-theme',t);}}catch(e){}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  const phKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  const phHost = process.env.NEXT_PUBLIC_POSTHOG_HOST;
  return (
    // THEME_INIT_SCRIPT sets data-theme on <html> before hydration, so the
    // attribute legitimately differs from the server render. Suppressing
    // only affects this element's own attributes, not its children.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <PictogramScript />
      </head>
      <body>
        <Suspense fallback={null}>
          <PostHogProvider phKey={phKey} phHost={phHost} env={resolveEnv()} />
        </Suspense>
        <SiteBanner />
        {children}
        <VersionWatcher />
        <TimezoneSync />
      </body>
    </html>
  );
}
