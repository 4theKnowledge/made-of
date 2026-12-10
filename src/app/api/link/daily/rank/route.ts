import type { NextRequest } from "next/server";
import { linkRankHandler } from "@/api/link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0578); see @/api/link. */
export function GET(req: NextRequest) {
  return linkRankHandler(req);
}
