import * as handlers from "@/api/notifications/unsubscribe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0567); see @/api/notifications/unsubscribe. */
export const { POST } = handlers;
