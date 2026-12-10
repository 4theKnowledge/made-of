/**
 * GET /api/path and GET /api/links/[code]/evidence, as plain web handlers
 * (Request in, Response out) so the Next route files and apps/server serve
 * them from one copy (runbook Phase 2c, T-0548): same statuses, bodies and
 * rate limits on both.
 */

import { getLiveSnapshot } from "@/graph/live";
import { isValidCode } from "@/graph/codes";
import { loadLinkEvidence } from "@/graph/load";
import { shortestPath } from "@/graph/snapshot";
import { limiters, visitorKey, withRateLimit } from "./rate-limit";
import { json, queryOf } from "./respond";

/** GET /api/path?from=&to=: the shortest route between two items, codes only. */
export function pathHandler(req: Request): Promise<Response> {
  // Phase 4 will plug in Better Auth and switch to the per-user daily limit
  // for signed-in users. For now everyone goes through the anon-daily bucket.
  return withRateLimit(req, limiters.pathAnonDaily, visitorKey(req), async () => {
    const q = queryOf(req);
    const fromCode = q.get("from") ?? "";
    const toCode = q.get("to") ?? "";
    if (!isValidCode(fromCode) || !isValidCode(toCode)) {
      return json({ error: "bad_request" }, 400);
    }
    const live = await getLiveSnapshot();
    const fromSlug = live.itemCodes.toId(fromCode);
    const toSlug = live.itemCodes.toId(toCode);
    const fromNode = fromSlug ? live.snapshot.bySlug.get(fromSlug) : null;
    const toNode = toSlug ? live.snapshot.bySlug.get(toSlug) : null;
    if (!fromNode || !toNode) return json({ error: "not_found" }, 404);
    const path = shortestPath(live.snapshot, fromNode.id, toNode.id);
    if (!path) return json({ error: "unreachable" }, 404);
    // Emit codes, not slugs; opaque to clients.
    return json({
      length: path.length - 1,
      steps: path.map((s) => ({
        item: live.itemCodes.toCode(live.snapshot.nodes.get(s.id)?.slug ?? "") ?? "",
        edge: s.edge,
      })),
    });
  });
}

/** GET /api/links/[code]/evidence: one link's evidence and sources. */
export function evidenceHandler(req: Request, code: string): Promise<Response> {
  return withRateLimit(req, limiters.evidence, visitorKey(req), async () => {
    if (!isValidCode(code)) return json({ error: "not_found" }, 404);
    const live = await getLiveSnapshot();
    const linkId = live.linkCodes.toId(code);
    if (!linkId) return json({ error: "not_found" }, 404);
    const payload = await loadLinkEvidence(linkId);
    if (!payload) return json({ error: "not_found" }, 404);
    return json({
      evidence: payload.evidence.map((e) => ({
        type: e.type,
        stance: e.stance,
        summary: e.summary,
        sources: e.sources.map((s) => ({
          id: s.id,
          kind: s.kind,
          title: s.title,
          authors: s.authors,
          year: s.year,
          published: s.published,
          url: s.url,
        })),
      })),
    });
  });
}
