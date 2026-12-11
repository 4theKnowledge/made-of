/**
 * Read-only item routes (T-0540, runbook Phase 2c, first group): search,
 * the item neighbourhood, everything-it-takes, the Explore view and the
 * pictograms. Each mirrors its Next handler under src/app/api line for line
 * and calls the same functions, so responses, status codes, cache headers
 * and rate limits match; the contract suite checks both.
 *
 * Next proxies these paths here when SERVER_ORIGIN is set: keep
 * PROXIED_SOURCES (../proxied.ts) in step with the routes below.
 */

import { Hono, type Context } from "hono";
import { limiters, visitorKey, withRateLimit, type RateLimiter } from "@/api/rate-limit";
import * as itemsDirectory from "@/api/items/directory";
import { shapeNeighbourhood } from "@/api/shape";
import { isValidCode } from "@/graph/codes";
import { getExploreView } from "@/graph/explore";
import { getLiveSnapshot } from "@/graph/live";
import { searchLive } from "@/graph/search";
import { everything } from "@/graph/snapshot";
import { isProduction } from "@/lib/runtime";

const notFound = (c: Context) => c.json({ error: "not_found" }, 404);

/** Same 429 and x-ratelimit-* headers as the Next handlers. */
function limited(c: Context, limiter: RateLimiter, handler: () => Promise<Response>) {
  return withRateLimit(c.req.raw, limiter, visitorKey(c.req.raw), handler) as Promise<Response>;
}

export const itemRoutes = new Hono();

itemRoutes.get("/api/search", (c) =>
  limited(c, limiters.search, async () => {
    const q = c.req.query("q") ?? "";
    if (q.trim().length < 2) return c.json({ results: [] });
    const live = await getLiveSnapshot();
    return c.json({ results: searchLive(live, q) });
  }),
);

/** The Directory (T-0563): live, non-canary items A to Z, no links. The
 *  handler is shared with Next. Registered before `/api/items/:code`, which
 *  would otherwise answer it (as a 404: "directory" isn't a code). */
itemRoutes.get("/api/items/directory", (c) => itemsDirectory.GET(c.req.raw));

itemRoutes.get("/api/items/:code", (c) =>
  limited(c, limiters.items, async () => {
    const code = c.req.param("code");
    if (!isValidCode(code)) return notFound(c);
    const live = await getLiveSnapshot();
    const slug = live.itemCodes.toId(code);
    if (!slug) return notFound(c);
    const node = live.snapshot.bySlug.get(slug);
    if (!node) return notFound(c);
    return c.json(shapeNeighbourhood(live, node), 200, {
      "cache-control": "public, max-age=0, s-maxage=120",
    });
  }),
);

/** The only endpoint that may return more than one item's neighbourhood. */
itemRoutes.get("/api/items/:code/everything", (c) =>
  limited(c, limiters.everythingPerUser, async () => {
    if (!isPaid(c.req.raw)) return c.json({ error: "payment_required" }, 402);
    const code = c.req.param("code");
    if (!isValidCode(code)) return notFound(c);
    const live = await getLiveSnapshot();
    const node = live.nodeByCode(code);
    if (!node) return notFound(c);
    const r = everything(live.snapshot, node.id);
    return c.json({
      items: r.items.map((x) => live.codeForId(x)).filter((x): x is string => Boolean(x)),
    });
  }),
);

/** Bowtie view. Includes canaries: an API surface, not a public item page. */
itemRoutes.get("/api/view/:code", (c) =>
  limited(c, limiters.items, async () => {
    const code = c.req.param("code");
    if (!isValidCode(code)) return notFound(c);
    const live = await getLiveSnapshot();
    const slug = live.itemCodes.toId(code);
    if (!slug) return notFound(c);
    const view = await getExploreView(slug, { includeCanary: true });
    if (!view) return notFound(c);
    return c.json(view);
  }),
);

const PICTOGRAM_CACHE = "public, max-age=60, stale-while-revalidate=86400";

/** An item's pictogram SVG inner markup, or null (callers fall back to the
 *  kind's). Hono hands over the path segment already percent-decoded. */
itemRoutes.get("/api/pictograms/item/:name", async (c) => {
  const name = c.req.param("name");
  const live = await getLiveSnapshot();
  const svg = live.snapshot.byName.get(name)?.pictogram ?? null;
  return c.json({ svg }, 200, {
    "cache-control": PICTOGRAM_CACHE,
    etag: `"v${live.version}-${name}"`,
  });
});

itemRoutes.get("/api/pictograms/kind/:code", async (c) => {
  const code = c.req.param("code");
  const live = await getLiveSnapshot();
  const svg = live.kindPictograms.get(code) ?? null;
  return c.json({ svg }, 200, {
    "cache-control": PICTOGRAM_CACHE,
    etag: `"v${live.version}-kind-${code}"`,
  });
});

/**
 * Stand-in for entitlements, as in the Next handler: only the dev header,
 * never in production. Phase 3 replaces both with the session's entitlements.
 */
function isPaid(req: Request): boolean {
  if (!isProduction()) {
    return req.headers.get("x-dev-entitlement") === "family";
  }
  return false;
}
