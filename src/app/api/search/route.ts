import { NextResponse, type NextRequest } from "next/server";
import { getLiveSnapshot } from "@/graph/live";
import { searchLive } from "@/graph/search";
import {
  limiters,
  visitorKey,
  withRateLimit,
} from "@/api/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Also served by apps/server (T-0540); Next proxies here when SERVER_ORIGIN
// is set, and this handler is the fallback when it isn't.
export async function GET(req: NextRequest) {
  return withRateLimit(req, limiters.search, visitorKey(req), async () => {
    const q = req.nextUrl.searchParams.get("q") ?? "";
    if (q.trim().length < 2) return NextResponse.json({ results: [] });
    const live = await getLiveSnapshot();
    return NextResponse.json({ results: searchLive(live, q) });
  }) as Promise<Response>;
}
