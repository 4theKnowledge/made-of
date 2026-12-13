import { cardEvidence, itemDetail } from "@/combine/thin-view";
import { loadCardLinks, loadCollection, openThinRun } from "@/combine/thin-view-db";

/**
 * GET /api/combine/runs/[id]/evidence?item=<id> (T-0762): the detail card's
 * Evidence view for one item in the caller's run. It covers only what the
 * card may already show (`itemDetail`'s rules: an item the player knows,
 * its recipes made of things they know), and withholds any text that names
 * something they haven't found (`cardEvidence`). Never a canary link. 404
 * for an item that isn't in the run's theme.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const opened = await openThinRun(req, id);
  if (opened instanceof Response) return opened;
  const itemId = new URL(req.url).searchParams.get("item") ?? "";
  if (!itemId) return Response.json({ error: "invalid item" }, { status: 400 });
  const collection = await loadCollection(opened.userId, opened.run.dailyKey || null);
  const detail = itemDetail(opened.bundle, opened.state, itemId, collection);
  if (!detail) return Response.json({ error: "item not found" }, { status: 404 });
  const recipeIds = detail.known ? detail.recipes.flatMap((r) => (r.recipeId ? [r.recipeId] : [])) : [];
  const rows = detail.known ? await loadCardLinks(recipeIds, itemId) : [];
  return Response.json(cardEvidence(opened.bundle, opened.state, detail, collection, rows));
}
