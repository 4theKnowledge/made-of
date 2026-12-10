/**
 * GET /api/items/directory (T-0563): the Directory as data, for the app.
 * Framework free (Request in, Response out), so Next and apps/server serve
 * the same handler. The web's /directory page renders the same loader
 * (src/graph/directory.ts). Cached at the edge like the item endpoints.
 */

import { json } from "@/api/respond";
import { limiters, visitorKey, withRateLimit } from "@/api/rate-limit";
import { directoryOf } from "@/graph/directory";
import { getLiveSnapshot } from "@/graph/live";

export async function GET(req: Request): Promise<Response> {
  return withRateLimit(req, limiters.items, visitorKey(req), async () =>
    json(directoryOf(await getLiveSnapshot()), 200, {
      "cache-control": "public, max-age=0, s-maxage=120",
    }),
  ) as Promise<Response>;
}
