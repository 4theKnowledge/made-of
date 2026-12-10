import * as handlers from "@/api/internal/combine-dailies/extend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0553); see @/api/internal/combine-dailies/extend. */
export const { POST } = handlers;
