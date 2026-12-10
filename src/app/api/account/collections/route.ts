import * as handlers from "@/api/account/collections";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0560); see @/api/account/collections. */
export const { GET } = handlers;
