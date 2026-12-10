import * as handlers from "@/api/admin/combine/daily/preview-manifest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0553); see @/api/admin/combine/daily/preview-manifest. */
export const { POST } = handlers;
