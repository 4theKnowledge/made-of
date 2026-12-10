import { expect, test } from "@playwright/test";
import { endRun, openCombine, playCombines } from "../helpers/combine";

/**
 * A shared Combine result, end to end: play, share, open the link the
 * share produced, and check its preview tags and image.
 */
test("combine share link opens a result page with a working preview", async ({ page, context, request }) => {
  test.skip(test.info().project.name !== "desktop", "clipboard share is checked on desktop");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openCombine(page, "endless");
  await playCombines(page, 2);
  await endRun(page);
  await page.getByRole("dialog", { name: "Run over" }).getByRole("button", { name: "Share", exact: true }).click();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  const url = /https?:\/\/\S+\/combine\/s\?\S+/.exec(text)?.[0];
  expect(url, `share text has a result link:\n${text}`).toBeTruthy();
  const path = new URL(url!).pathname + new URL(url!).search;

  const html = await (await request.get(path)).text();
  expect(html).toMatch(/<meta property="og:title" content="Combine · Endless/);
  const og = /<meta property="og:image" content="([^"]+)"/.exec(html)?.[1];
  expect(og).toBeTruthy();
  const ogUrl = new URL(og!.replaceAll("&amp;", "&"));
  const img = await request.get(ogUrl.pathname + ogUrl.search);
  expect(img.status()).toBe(200);
  expect(img.headers()["content-type"]).toContain("image/png");

  await page.goto(path);
  await expect(page.getByText("Shared result")).toBeVisible();
});
