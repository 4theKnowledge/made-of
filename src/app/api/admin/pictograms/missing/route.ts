import * as handlers from "@/api/admin/pictograms/missing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0553); see @/api/admin/pictograms/missing. */
export const { GET } = handlers;
