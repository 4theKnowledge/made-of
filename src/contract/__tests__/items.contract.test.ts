import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canaryItemCount, canaryPairs, insertDraftItem, liveItemCount, makeAdmin } from "./db";
import { cleanup, expectRateLimit, expectContract, expectError, guest, user } from "./harness";

let water: string;
let total: number;

/** Every distinct item code anywhere in a JSON body. */
function codesIn(body: unknown): Set<string> {
  return new Set(JSON.stringify(body).match(/"[0-9abcdefghjkmnpqrstvwxyz]{8}"/g) ?? []);
}

async function codeFor(name: string): Promise<string> {
  const { results } = expectContract("GET /api/search", await guest().get("/api/search", { q: name }));
  const hit = results.find((r) => r.name === name);
  if (!hit) throw new Error(`no item named ${name}`);
  return hit.code;
}

beforeAll(async () => {
  water = await codeFor("water");
  total = await liveItemCount();
});

afterAll(cleanup);

describe("Item neighbourhood", () => {
  it("one item's links with opaque codes", async () => {
    const body = expectContract("GET /api/items/[code]", await guest().get(`/api/items/${water}`));
    expect(body.code).toBe(water);
    expect(body.up.length + body.down.length).toBeGreaterThan(0);
  });

  it("404s malformed and unknown codes", async () => {
    expectError(await guest().get("/api/items/WATER"), 404);
    expectError(await guest().get("/api/items/zzzzzzzz"), 404);
  });

  it("rate limit: 60 a minute per visitor", async () => {
    const c = guest();
    await expectRateLimit(() => c.get(`/api/items/${water}`), 60);
  });
});

describe("Explore view", () => {
  it("one item, its links and one origin chain", async () => {
    const body = expectContract("GET /api/view/[code]", await guest().get(`/api/view/${water}`));
    expect(body.item.code).toBe(water);
    // When it went live (T-0792): an ISO date, or null for launch content.
    expect(body.addedAt === null || typeof body.addedAt === "string").toBe(true);
    expectError(await guest().get("/api/view/zzzzzzzz"), 404);
  });
});

describe("Search", () => {
  it("at most ten live items; short queries return nothing", async () => {
    const body = expectContract("GET /api/search", await guest().get("/api/search", { q: "ro" }));
    expect(body.results.length).toBeGreaterThan(0);
    expect(expectContract("GET /api/search", await guest().get("/api/search", { q: "r" })).results).toEqual([]);
  });

  it("rate limit: 30 a minute per visitor", async () => {
    const c = guest();
    await expectRateLimit(() => c.get("/api/search", { q: "water" }), 30);
  });
});

describe("Path", () => {
  it("codes only, one route", async () => {
    const rock = await codeFor("rock");
    const body = expectContract("GET /api/path", await guest().get("/api/path", { from: water, to: rock }));
    expect(body.steps.length).toBe(body.length + 1);
    expect(body.steps[0].item).toBe(water);
  });

  it("400s malformed codes", async () => {
    expectError(await guest().get("/api/path", { from: "x", to: water }), 400);
  });
});

describe("Evidence", () => {
  it("evidence for a link; 404 for unknown", async () => {
    const view = expectContract("GET /api/view/[code]", await guest().get(`/api/view/${water}`));
    const withEvidence = [...view.up, ...view.down].find((e) => e.hasEvidence);
    expect(withEvidence, "water has an evidenced link").toBeTruthy();
    const body = expectContract(
      "GET /api/links/[code]/evidence",
      await guest().get(`/api/links/${withEvidence!.linkCode}/evidence`),
    );
    expect(body.evidence.length).toBeGreaterThan(0);
    expectError(await guest().get("/api/links/zzzzzzzz/evidence"), 404);
  });
});

describe("Directory", () => {
  it("every live item A to Z, names and tiles only", async () => {
    const res = await guest().get("/api/items/directory");
    const body = expectContract("GET /api/items/directory", res);
    expect(res.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=120");
    expect(body.items.length).toBe(total - (await canaryItemCount()));
    const names = body.items.map((i) => i.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(body.items.find((i) => i.code === water)?.name).toBe("water");
    // A list of names, never the graph: no item carries links.
    for (const it of body.items) expect(Object.keys(it).sort()).toEqual(["code", "kind", "name", "slug", "symbol", "tier"]);
  });

  it("leaves out drafts and canary items", async () => {
    const admin = await user("directory");
    await makeAdmin(admin);
    const draft = await insertDraftItem();
    const canary = await insertDraftItem({ canary: true });
    try {
      expect((await admin.post("/api/admin/snapshot/reload")).status).toBe(200);
      const body = expectContract("GET /api/items/directory", await guest().get("/api/items/directory"));
      const slugs = body.items.map((i) => i.slug);
      expect(slugs).not.toContain(draft.slug);
      expect(slugs).not.toContain(canary.slug);
      const page = await guest().get("/directory");
      expect(page.text).not.toContain(draft.slug);
      expect(page.text).not.toContain(canary.slug);
    } finally {
      await draft.remove();
      await canary.remove();
      await admin.post("/api/admin/snapshot/reload");
    }
  });
});

describe("Hard rule: never the whole graph", () => {
  it("no free response carries more than half the items", async () => {
    // The busiest item (a mine) links to over a quarter of everything, so
    // the bound is generous; the point is that nothing free ships the lot.
    const c = guest();
    const rock = await codeFor("rock");
    const bodies = [
      (await c.get(`/api/items/${water}`)).json,
      (await c.get(`/api/view/${water}`)).json,
      (await c.get("/api/search", { q: "a" })).json,
      (await c.get("/api/path", { from: water, to: rock })).json,
    ];
    for (const b of bodies) expect(codesIn(b).size).toBeLessThan(total / 2);
  });

  it("everything-it-takes is paid only", async () => {
    expectError(await guest().get(`/api/items/${water}/everything`), 402);
    expectError(await (await user("everything")).get(`/api/items/${water}/everything`), 402);
  });

  it("with the entitlement (dev header), it returns codes only", async () => {
    const res = await guest().get(`/api/items/${water}/everything`, undefined, { "x-dev-entitlement": "family" });
    const body = expectContract("GET /api/items/[code]/everything", res);
    expect(body.items.length).toBeGreaterThan(0);
  });
});

describe("Hard rule: canary links in the API only", () => {
  it("each canary is in its item's API response but not on either item page", async () => {
    const pairs = await canaryPairs();
    expect(pairs.length, "the seed has canaries").toBeGreaterThan(0);
    const c = guest();
    for (const { from, to } of pairs) {
      const fromCode = await codeFor(from.replace(/-/g, " "));
      const toCode = await codeFor(to.replace(/-/g, " "));
      const api = expectContract("GET /api/items/[code]", await c.get(`/api/items/${fromCode}`));
      expect([...api.up, ...api.down].map((e) => e.item), `canary ${from} → ${to} in the API`).toContain(toCode);

      const fromPage = await c.get(`/i/${from}`);
      expect(fromPage.status).toBe(200);
      expect(fromPage.text, `/i/${from} must not link the canary`).not.toContain(`href="/i/${to}"`);
      const toPage = await c.get(`/i/${to}`);
      expect(toPage.text, `/i/${to} must not link the canary`).not.toContain(`href="/i/${from}"`);
    }
  });
});

describe("Hard rule: only live content is public", () => {
  it("a draft item is in no search, item page, sitemap or llms.txt", async () => {
    const admin = await user("admin");
    await makeAdmin(admin);
    const draft = await insertDraftItem();
    try {
      expect((await admin.post("/api/admin/snapshot/reload")).status).toBe(200);
      const c = guest();
      const found = expectContract("GET /api/search", await c.get("/api/search", { q: draft.name }));
      expect(found.results).toEqual([]);
      expect((await c.get(`/i/${draft.slug}`)).status).toBe(404);
      expect((await c.get("/sitemap.xml")).text).not.toContain(draft.slug);
      expect((await c.get("/llms.txt")).text).not.toContain(draft.slug);
    } finally {
      await draft.remove();
      await admin.post("/api/admin/snapshot/reload");
    }
  });
});
