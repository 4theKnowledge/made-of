import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { collectionBook } from "@/combine/thin-view";
import { loadCollection, openThinRun } from "@/combine/thin-view-db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/combine/runs/[id]/book (T-0557): the collection book for the
 * caller's run: the theme's collectables by kind, finds named (lifetime in
 * the run's scope plus this run), the rest only counted. For a thin client
 * without the theme bundle (D14). Dev-gated like `/move`.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const opened = await openThinRun(req, id);
  if (opened instanceof Response) return opened;
  const collection = await loadCollection(opened.userId, opened.run.dailyKey || null);
  return NextResponse.json({
    ...collectionBook(opened.bundle, opened.state, collection),
    signedIn: opened.userId != null,
  });
}
