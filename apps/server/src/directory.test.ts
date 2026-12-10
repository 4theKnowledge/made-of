/**
 * apps/server: GET /api/items/directory (T-0563), the Directory as data.
 * Against the in-memory fixture: the shared loader's list in the contract's
 * shape, A to Z, live items only (the snapshot holds nothing else), no
 * canary items, no links, and the items group's cache header and limiter.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ItemsDirectory } from "@made-of/contract/items";
import { resetAllLimiters } from "@/api/rate-limit";
import { directoryOf } from "@/graph/directory";
import { setLiveSnapshotForTesting, type LiveSnapshot } from "@/graph/live";
import { createApp } from "./app";
import { buildFixture } from "./fixture";
import { PROXIED_SOURCES } from "./proxied";

const app = createApp();
const PATH = "/api/items/directory";
let live: LiveSnapshot;
let ip = 0;

function get(path = PATH) {
  ip += 1;
  return app.request(path, { headers: { "cf-connecting-ip": `10.4.0.${ip}` } });
}

beforeAll(() => {
  live = buildFixture();
  setLiveSnapshotForTesting(live);
});
afterAll(() => setLiveSnapshotForTesting(null));
afterEach(() => resetAllLimiters());

describe("GET /api/items/directory", () => {
  it("is served here and proxied from Next", () => {
    expect(PROXIED_SOURCES).toContain(PATH);
  });

  it("every item A to Z in the contract's shape, with the item endpoints' cache header", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=120");
    expect(res.headers.get("x-ratelimit-remaining")).toBe("59");
    const body = ItemsDirectory.response.parse(await res.json());
    expect(body).toEqual(directoryOf(live));
    expect(body.items.length).toBe(live.snapshot.nodes.size);
    const names = body.items.map((i) => i.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    const water = body.items.find((i) => i.slug === "water")!;
    expect(water.code).toBe(live.itemCodes.toCode("water"));
    expect(live.nodeByCode(water.code)?.name).toBe(water.name);
  });

  it("names and tiles only: no links, recipes, facts or pictograms", async () => {
    const body = (await (await get()).json()) as { items: Record<string, unknown>[] };
    for (const it of body.items) {
      expect(Object.keys(it).sort()).toEqual(["code", "kind", "name", "slug", "symbol", "tier"]);
    }
  });

  it("leaves canary items out", async () => {
    const water = live.snapshot.bySlug.get("water")!;
    water.isCanary = true;
    try {
      const body = (await (await get()).json()) as { items: { slug: string }[] };
      expect(body.items.map((i) => i.slug)).not.toContain("water");
      expect(body.items.length).toBe(live.snapshot.nodes.size - 1);
    } finally {
      water.isCanary = false;
    }
  });

  it("shares the items limiter: 60 a minute per visitor", async () => {
    const send = () => app.request(PATH, { headers: { "cf-connecting-ip": "10.4.9.9" } });
    for (let i = 0; i < 60; i++) expect((await send()).status).toBe(200);
    const res = await send();
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
  });
});
