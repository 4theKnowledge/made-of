import * as handlers from "@/api/admin/email-test";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0553); see @/api/admin/email-test. */
export const { GET, POST } = handlers;
