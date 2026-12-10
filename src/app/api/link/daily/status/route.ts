import { NextResponse, type NextRequest } from "next/server";
import { isDayKey } from "@made-of/core/combine/daily-window";
import { linkResult } from "@/graph/link-runs";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/link/daily/status?day=YYYY-MM-DD (T-0471)
 * returns: { result: LinkResult | null }
 *
 * The signed-in player's stored result for a day, so a second device shows
 * the day as played. Signed-out callers always get null.
 */
export async function GET(req: NextRequest) {
  const day = req.nextUrl.searchParams.get("day") ?? "";
  if (!isDayKey(day)) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const uid = (await getSession())?.user?.id;
  if (!uid) return NextResponse.json({ result: null });
  return NextResponse.json({ result: await linkResult(uid, day) });
}
