import { NextResponse, type NextRequest } from "next/server";
import { itemDetail } from "@/combine/thin-view";
import { loadCollection, openThinRun } from "@/combine/thin-view-db";
import { getLiveSnapshot } from "@/graph/live";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/combine/runs/[id]/item?item=<id> (T-0557): the detail card for
 * one item in the caller's run, for a thin client that has no recipes
 * (D14). It reveals only what the player has earned, by the web card's
 * rules (see `itemDetail`). Dev-gated like `/move`; 404 for an item that
 * isn't in the run's theme.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const opened = await openThinRun(req, id);
  if (opened instanceof Response) return opened;
  const itemId = req.nextUrl.searchParams.get("item") ?? "";
  if (!itemId) return NextResponse.json({ error: "invalid item" }, { status: 400 });
  const collection = await loadCollection(opened.userId, opened.run.dailyKey || null);
  const detail = itemDetail(opened.bundle, opened.state, itemId, collection);
  if (!detail) return NextResponse.json({ error: "item not found" }, { status: 404 });
  // The item page's code, only once the card may link out (every
  // neighbour known), so the link can't spoil a discovery.
  const code = detail.canExplore ? ((await getLiveSnapshot()).itemCodes.toCode(detail.item.slug) ?? null) : null;
  return NextResponse.json({ ...detail, code });
}
