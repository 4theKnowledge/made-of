import * as handlers from "@/api/dev/sign-in";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0567); see @/api/dev/sign-in. */
export const { POST } = handlers;
