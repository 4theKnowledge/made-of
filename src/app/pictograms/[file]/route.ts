import type { NextRequest } from "next/server";
import { getLiveSnapshot } from "@/graph/live";
import { pictogramBundle } from "@/pictograms/bundle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /pictograms/<hash>.js — the client pictogram bundle (T-0396).
 *
 *  - `<current hash>.js`: immutable, cached forever by browser and CDN.
 *  - `current.js` (used by pages rendered without the snapshot, e.g. at
 *    build time) or a stale hash: the current bundle with a short cache
 *    plus stale-while-revalidate, so it never pins old content to a URL.
 *
 *  Pictograms are public artwork; no auth. */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  const m = /^([0-9a-f]{16}|current)\.js$/.exec(file);
  if (!m) return new Response("Not found", { status: 404 });
  const { hash, body } = pictogramBundle(await getLiveSnapshot());
  const exact = m[1] === hash;
  return new Response(body, {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": exact
        ? "public, max-age=31536000, immutable"
        : "public, max-age=60, stale-while-revalidate=86400",
      "x-content-type-options": "nosniff",
    },
  });
}
