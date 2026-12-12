import * as handlers from "@/api/combine/runs/[id]/moves";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set; see @/api/combine/runs/[id]/moves (T-0645). */
export const { POST } = handlers;
