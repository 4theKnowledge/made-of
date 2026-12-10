import * as handlers from "@/api/account/notifications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0567); see @/api/account/notifications. */
export const { GET, PUT } = handlers;
