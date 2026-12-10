import { expect, test } from "@playwright/test";

/**
 * What crawlers and link previews see. These are HTTP checks on the
 * server-rendered HTML, so they hold for any client that serves the same
 * URLs (CLAUDE.md "Crawlers" rule; runbook Phase 1a flow 10).
 */
test.describe("SEO and crawlers", () => {
  test("item page is server-rendered with title, description, canonical, OG image and JSON-LD", async ({ request }) => {
    const res = await request.get("/i/water");
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(html).toMatch(/<title>[^<]*Water[^<]*<\/title>/i);
    expect(html).toMatch(/<meta name="description" content="[^"]+"/);
    expect(html).toMatch(/<link rel="canonical" href="[^"]*\/i\/water"/);
    expect(html).toMatch(/<meta property="og:image" content="[^"]+"/);
    expect(html).toContain('type="application/ld+json"');
  });

  test("item OG image renders", async ({ request }) => {
    const html = await (await request.get("/i/water")).text();
    const og = /<meta property="og:image" content="([^"]+)"/.exec(html)?.[1];
    expect(og).toBeTruthy();
    const img = await request.get(new URL(og!.replaceAll("&amp;", "&")).pathname + new URL(og!.replaceAll("&amp;", "&")).search);
    expect(img.status()).toBe(200);
    expect(img.headers()["content-type"]).toContain("image/png");
  });

  test("robots.txt blocks api, admin and training crawlers", async ({ request }) => {
    const txt = await (await request.get("/robots.txt")).text();
    expect(txt).toContain("Disallow: /api/");
    expect(txt).toContain("Disallow: /admin/");
    for (const bot of ["GPTBot", "CCBot", "Google-Extended"]) {
      expect(txt).toMatch(new RegExp(`User-Agent: ${bot}\\s+Disallow: /\\s`));
    }
    expect(txt).toMatch(/Sitemap: \S+\/sitemap\.xml/);
  });

  test("sitemap lists item pages that resolve, and no admin or api URLs", async ({ request }) => {
    const xml = await (await request.get("/sitemap.xml")).text();
    expect(xml).toContain("/i/water");
    expect(xml).not.toMatch(/\/(admin|api)\//);
    // T-0505: item URLs once used database ids and every one was a 404.
    const items = [...xml.matchAll(/<loc>[^<]*(\/i\/[^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(items.length).toBeGreaterThan(10);
    for (const path of sample(items, 8)) expect((await request.get(path)).status(), path).toBe(200);
  });

  test("llms.txt links item pages that resolve", async ({ request }) => {
    const res = await request.get("/llms.txt");
    expect(res.status()).toBe(200);
    const items = [...(await res.text()).matchAll(/\((?:https?:\/\/[^/)]+)?(\/i\/[^)\s]+)\)/g)].map((m) => m[1]);
    expect(items.length).toBeGreaterThan(10);
    for (const path of sample(items, 8)) expect((await request.get(path)).status(), path).toBe(200);
  });
});

/** Evenly spaced picks, so the check is stable run to run. */
function sample<T>(xs: T[], n: number): T[] {
  const step = Math.max(1, Math.floor(xs.length / n));
  return xs.filter((_, i) => i % step === 0).slice(0, n);
}
