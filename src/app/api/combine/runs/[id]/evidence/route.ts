import * as handlers from "@/api/combine/runs/[id]/evidence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0762); see @/api/combine/runs/[id]/evidence. */
export const { GET } = handlers;
