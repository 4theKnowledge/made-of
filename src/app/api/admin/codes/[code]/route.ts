import * as handlers from "@/api/admin/codes/[code]";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0553); see @/api/admin/codes/[code]. */
export const { DELETE } = handlers;
