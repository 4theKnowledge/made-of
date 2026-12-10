import type { NextRequest } from "next/server";
import { pathHandler } from "@/api/path-evidence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0548); see @/api/path-evidence. */
export function GET(req: NextRequest) {
  return pathHandler(req);
}
