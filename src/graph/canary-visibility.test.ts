/**
 * Hard rule: canary items appear only in API responses, never on item pages,
 * explore pages, the craft picker or llms.txt (security audit H1, H2, M1).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { loadKnowledgeBase } from "../data/load";
import { toRows } from "../data/rows";
import { buildSnapshot } from "./snapshot";
import { buildCodeMap } from "./codes";
import { buildClosedSet } from "./link";
import { makeLiveSnapshot, setLiveSnapshotForTesting } from "./live";
import type { GraphNode } from "./types";
import { getItemPage } from "./queries";
import { getExploreView } from "./explore";
import { GET as getLlms } from "../app/llms.txt/route";
import { GET as getPicker } from "../app/api/craft/picker/route";

let canary: GraphNode;

beforeAll(() => {
  const rows = toRows(loadKnowledgeBase());
  const snapshot = buildSnapshot(rows);
  // Flag one pickable item (has recipes, not a fundamental) as a canary.
  const target = [...snapshot.nodes.values()].find(
    (n) => n.recipes.length > 0 && n.tier !== "F",
  );
  if (!target) throw new Error("fixture has no pickable item");
  target.isCanary = true;
  canary = target;
  const itemCodes = buildCodeMap(
    [...snapshot.nodes.values()].map((n) => n.slug),
    "test-seed",
  );
  const linkCodes = buildCodeMap(
    rows.links.map((l) => l.id).filter((id): id is string => Boolean(id)),
    "test-seed:links",
  );
  setLiveSnapshotForTesting(
    makeLiveSnapshot({
      snapshot,
      itemCodes,
      linkCodes,
      closed: buildClosedSet(snapshot),
      kindPictograms: new Map(),
      version: 1,
    }),
  );
});

describe("canary item visibility", () => {
  it("item page hides canary items unless includeCanary", async () => {
    expect(await getItemPage(canary.slug)).toBeNull();
    expect(await getItemPage(canary.slug, { includeCanary: true })).not.toBeNull();
  });

  it("explore view hides canary items unless includeCanary", async () => {
    expect(await getExploreView(canary.slug)).toBeNull();
    expect(
      await getExploreView(canary.slug, { includeCanary: true }),
    ).not.toBeNull();
  });

  it("llms.txt omits canary items", async () => {
    const text = await (await getLlms()).text();
    expect(text).not.toContain(`[${canary.name}](`);
    expect(text).toMatch(/^- \[/m);
  });

  it("craft picker omits canary items", async () => {
    const req = new NextRequest(
      `http://localhost/api/craft/picker?q=${encodeURIComponent(canary.name)}`,
      { headers: { "cf-connecting-ip": "10.0.0.9" } },
    );
    const res = (await getPicker(req)) as Response;
    const body = (await res.json()) as { results: Array<{ slug: string }> };
    expect(body.results.some((r) => r.slug === canary.slug)).toBe(false);
  });
});
