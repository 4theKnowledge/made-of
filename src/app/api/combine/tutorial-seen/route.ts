import * as handlers from "@/api/combine/tutorial-seen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0566); see @/api/combine/tutorial-seen. */
export const { GET, POST } = handlers;
