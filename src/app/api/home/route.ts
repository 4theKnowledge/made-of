import * as handlers from "@/api/home";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0578); see @/api/home. */
export const { GET } = handlers;
