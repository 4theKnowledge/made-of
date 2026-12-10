/**
 * The stealth-mode item preview stub (T-0592). With STEALTH_MODE=1 the
 * middleware rewrites a signed-out /i/<slug> to /i/<slug>/preview; that
 * rewrite is unit-tested in src/middleware.test.ts. The harness runs with
 * stealth off, so this hits the stub route directly and checks what a
 * link-preview bot would read: the og and twitter title and image, noindex,
 * a way to sign in, and none of the item's links or recipes.
 */

import { and, eq, inArray, or } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb, schema } from "@/db/client";
import { BASE_URL } from "./harness";
import { insertDraftItem } from "./db";

const get = (path: string) => fetch(BASE_URL + path, { redirect: "manual" });

/** A live, non-canary item with at least one live neighbour, and the
 *  names of those neighbours. */
async function itemWithNeighbours() {
  const db = getDb();
  const rows = await db
    .select({ id: schema.items.id, slug: schema.items.slug, name: schema.items.name, target: schema.links.targetItemId })
    .from(schema.links)
    .leftJoin(schema.recipes, eq(schema.links.recipeId, schema.recipes.id))
    .innerJoin(
      schema.items,
      or(eq(schema.items.id, schema.links.itemId), eq(schema.items.id, schema.recipes.itemId)),
    )
    .where(and(eq(schema.items.status, "live"), eq(schema.items.isCanary, false), eq(schema.links.isCanary, false)))
    .limit(50);
  expect(rows.length).toBeGreaterThan(0);
  const item = rows[0];
  const targets = rows.filter((r) => r.id === item.id).map((r) => r.target);
  const names = await db
    .select({ name: schema.items.name })
    .from(schema.items)
    .where(and(inArray(schema.items.id, targets), eq(schema.items.status, "live")));
  return { slug: item.slug, name: item.name, neighbours: names.map((n) => n.name) };
}

const meta = (html: string, key: string) =>
  new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`).exec(html)?.[1] ?? null;

describe("item preview stub (T-0592)", () => {
  it("carries the item's og and twitter title and image, noindex, and sign-in", async () => {
    const item = await itemWithNeighbours();
    const res = await get(`/i/${item.slug}/preview`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
    const html = await res.text();
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");

    expect(meta(html, "og:title")).toBe(esc(`${item.name} · Made Of`));
    expect(meta(html, "twitter:title")).toBe(esc(`${item.name} · Made Of`));
    expect(new URL(meta(html, "og:image")!).pathname).toBe(`/i/${item.slug}/opengraph-image`);
    expect(new URL(meta(html, "twitter:image")!).pathname).toBe(`/i/${item.slug}/opengraph-image`);
    expect(meta(html, "twitter:card")).toBe("summary_large_image");
    expect(meta(html, "robots")).toMatch(/noindex/);
    expect(html).toContain(`href="/sign-in?next=%2Fi%2F${encodeURIComponent(item.slug)}"`);

    // Nothing from the item's neighbourhood. The stub's own copy ("traced
    // back to the big bang") comes out first, since the big bang is an item.
    const body = html.split(esc(`What ${item.name} is made of, traced back to the big bang.`)).join("");
    for (const n of item.neighbours) {
      if (n.length >= 4) expect(body, n).not.toContain(esc(n));
    }
    expect(html).not.toMatch(/Made from|Explore this/);
  });

  it("sends a draft, a canary or an unknown slug to sign-in, alike", async () => {
    const draft = await insertDraftItem();
    const canary = await insertDraftItem({ canary: true });
    try {
      for (const slug of [draft.slug, canary.slug, "contract-no-such-item"]) {
        const res = await get(`/i/${slug}/preview`);
        expect(res.status, slug).toBe(307);
        const to = new URL(res.headers.get("location")!, BASE_URL);
        expect(to.pathname, slug).toBe("/sign-in");
        expect(to.searchParams.get("next"), slug).toBe(`/i/${slug}`);
        expect(await res.text(), slug).not.toContain(slug === draft.slug ? draft.name : canary.name);
      }
    } finally {
      await draft.remove();
      await canary.remove();
    }
  });

  it("serves the preview image as a PNG", async () => {
    const item = await itemWithNeighbours();
    const res = await get(`/i/${item.slug}/opengraph-image`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/image\/png/);
  });
});
