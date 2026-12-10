import * as handlers from "@/api/admin/changelog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0553); see @/api/admin/changelog. */
export const { GET, POST } = handlers;
