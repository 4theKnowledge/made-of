import * as handlers from "@/api/combine/daily/leaderboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0566); see @/api/combine/daily/leaderboard. */
export const { GET } = handlers;
