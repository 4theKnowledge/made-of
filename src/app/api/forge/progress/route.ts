import * as handlers from "@/api/forge/progress";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0828); see @/api/forge/progress. */
export const { GET, POST } = handlers;
