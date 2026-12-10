import * as handlers from "@/api/items/directory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0563); see @/api/items/directory. */
export const { GET } = handlers;
