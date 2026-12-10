import type { MetadataRoute } from "next";
import { getLiveSnapshot } from "@/graph/live";
import { LINK_PAUSED } from "@/graph/link-live";

/**
 * Sitemap: every live item page, plus static entry points. Canaries are
 * excluded (we only emit entries for items visible on item pages).
 *
 * The base URL comes from NEXT_PUBLIC_SITE_URL in prod; falls back to the
 * localhost origin for dev so you can at least verify the shape.
 */
// Must run at request time: the sitemap reads from Postgres via the snapshot
// loader, which isn't available during `next build`.
export const dynamic = "force-dynamic";
export const revalidate = 3600;

const BASE_URL =
  process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const live = await getLiveSnapshot();

  const now = new Date();
  const staticRoutes: MetadataRoute.Sitemap = [
    {
      url: `${BASE_URL}/`,
      lastModified: now,
      changeFrequency: "daily",
      priority: 1,
    },
    {
      url: `${BASE_URL}/combine`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    ...(LINK_PAUSED
      ? []
      : [
          {
            url: `${BASE_URL}/link`,
            lastModified: now,
            changeFrequency: "daily" as const,
            priority: 0.8,
          },
        ]),
    {
      url: `${BASE_URL}/leaderboard`,
      lastModified: now,
      changeFrequency: "daily",
      priority: 0.7,
    },
    {
      url: `${BASE_URL}/about`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.5,
    },
    {
      url: `${BASE_URL}/pricing`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.5,
    },
  ];

  const itemRoutes: MetadataRoute.Sitemap = [...live.snapshot.nodes.values()]
    .filter((n) => !n.isCanary)
    .map((n) => ({
      url: `${BASE_URL}/i/${n.slug}`,
      lastModified: now,
      changeFrequency: "weekly" as const,
      priority: 0.7,
    }));

  return [...staticRoutes, ...itemRoutes];
}
