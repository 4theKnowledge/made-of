/**
 * apps/server: the path and evidence group (T-0548) against the in-memory
 * snapshot. The evidence loader is the one DB read, stubbed here; the
 * contract suite reads real evidence over HTTP on :3000 and :4000.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setLiveSnapshotForTesting, type LiveSnapshot } from "@/graph/live";
import { shortestPath } from "@/graph/snapshot";
import { resetAllLimiters } from "@/api/rate-limit";
import { loadLinkEvidence } from "@/graph/load";
import { createApp } from "./app";
import { buildFixture } from "./fixture";

vi.mock("@/graph/load", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/graph/load")>()),
  loadLinkEvidence: vi.fn(),
}));

let live: LiveSnapshot;
let ipCounter = 0;
const app = createApp();

function get(path: string, ip = `10.4.0.${++ipCounter}`) {
  return app.request(path, { headers: { "cf-connecting-ip": ip } });
}

beforeAll(() => {
  live = buildFixture();
  setLiveSnapshotForTesting(live);
});
afterAll(() => setLiveSnapshotForTesting(null));
afterEach(() => {
  resetAllLimiters();
  vi.mocked(loadLinkEvidence).mockReset();
});

const code = (slug: string) => live.itemCodes.toCode(slug)!;

describe("GET /api/path", () => {
  it("the shortest route as codes, start first with no edge", async () => {
    const res = await get(`/api/path?from=${code("water")}&to=${code("rock")}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    const body = (await res.json()) as { length: number; steps: { item: string; edge: unknown }[] };
    const water = live.snapshot.bySlug.get("water")!;
    const rock = live.snapshot.bySlug.get("rock")!;
    const expected = shortestPath(live.snapshot, water.id, rock.id)!;
    expect(body.length).toBe(expected.length - 1);
    expect(body.steps.map((s) => s.item)).toEqual(
      expected.map((s) => live.itemCodes.toCode(live.snapshot.nodes.get(s.id)!.slug)),
    );
    expect(body.steps[0]).toEqual({ item: code("water"), edge: null });
  });

  it("400 for malformed codes, 404 for unknown ones", async () => {
    expect(await (await get(`/api/path?from=x&to=${code("water")}`)).json()).toEqual({ error: "bad_request" });
    expect((await get(`/api/path?to=${code("water")}`)).status).toBe(400);
    const unknown = await get(`/api/path?from=aaaaaaaa&to=${code("water")}`);
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "not_found" });
  });

  it("5 a day per visitor, then 429", async () => {
    const url = `/api/path?from=${code("water")}&to=${code("rock")}`;
    for (let i = 0; i < 5; i++) expect((await get(url, "10.4.9.9")).status).toBe(200);
    const res = await get(url, "10.4.9.9");
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("GET /api/links/:code/evidence", () => {
  const evidence = {
    link: {},
    evidence: [
      {
        id: "ev1",
        type: "textbook",
        stance: "supports",
        summary: "It is so.",
        internalNote: "never leaves",
        sources: [
          {
            id: "s1",
            kind: "book",
            title: "A Book",
            authors: "A. Author",
            year: 2001,
            published: "Press",
            url: "https://example.test/book",
            reviewerEmail: "never@leaves.test",
          },
        ],
      },
    ],
  };

  it("public fields only, for a known link", async () => {
    const [linkId, linkCode] = live.linkCodes.entries().next().value!;
    vi.mocked(loadLinkEvidence).mockResolvedValue(evidence as never);
    const res = await get(`/api/links/${linkCode}/evidence`);
    expect(res.status).toBe(200);
    expect(loadLinkEvidence).toHaveBeenCalledWith(linkId);
    expect(await res.json()).toEqual({
      evidence: [
        {
          type: "textbook",
          stance: "supports",
          summary: "It is so.",
          sources: [
            {
              id: "s1",
              kind: "book",
              title: "A Book",
              authors: "A. Author",
              year: 2001,
              published: "Press",
              url: "https://example.test/book",
            },
          ],
        },
      ],
    });
  });

  it("404 for malformed, unknown and vanished links", async () => {
    expect((await get("/api/links/NOPE/evidence")).status).toBe(404);
    expect((await get("/api/links/aaaaaaaa/evidence")).status).toBe(404);
    const [, linkCode] = live.linkCodes.entries().next().value!;
    vi.mocked(loadLinkEvidence).mockResolvedValue(null);
    const gone = await get(`/api/links/${linkCode}/evidence`);
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ error: "not_found" });
    expect(loadLinkEvidence).toHaveBeenCalledTimes(1);
  });
});
