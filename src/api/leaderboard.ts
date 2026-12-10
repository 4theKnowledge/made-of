/**
 * GET /api/leaderboard (T-0578): the leaderboard page's own data for the
 * app, the days on offer, each day's target and the viewer's handle. The
 * web's /leaderboard renders the same loader
 * (src/lib/stats/leaderboard-view.ts). Framework free, so Next and
 * apps/server serve the same handler. The ranked rows stay on the per-day
 * routes.
 */

import { requestSession } from "@/api/combine/request";
import { limiters, visitorKey, withRateLimit } from "@/api/rate-limit";
import { json } from "@/api/respond";
import { loadLeaderboardView } from "@/lib/stats/leaderboard-view";

export async function GET(req: Request): Promise<Response> {
  return withRateLimit(req, limiters.search, visitorKey(req), async () => {
    const session = await requestSession(req);
    const handle = (session?.user as { handle?: string | null } | undefined)?.handle ?? null;
    return json(await loadLeaderboardView(handle), 200, { "cache-control": "private, no-store" });
  }) as Promise<Response>;
}
