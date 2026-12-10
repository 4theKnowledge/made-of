import type { NextRequest } from "next/server";
import { linkFreeplayStartHandler } from "@/api/link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0548); see @/api/link. */
export function POST(req: NextRequest) {
  return linkFreeplayStartHandler(req);
}
