import * as handlers from "@/api/combine/runs/[id]/local";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set; see @/api/combine/runs/[id]/local (T-0645). */
export const { GET } = handlers;
