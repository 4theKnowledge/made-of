import * as handlers from "@/api/dev/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0577); see @/api/dev/users. */
export const { GET } = handlers;
