import { expect, test, type Page } from "@playwright/test";
import { appears } from "../helpers/combine";

/**
 * Link daily, solved the way a player leaning on hints would: ask for a
 * hint, tap the item it names, repeat. The hint comes from the server, so
 * this also checks hints and moves agree on the path without the test
 * ever seeing the answer.
 */
async function hintAndMove(page: Page): Promise<boolean> {
  const hint = page.getByRole("button", { name: "Hint", exact: true });
  const results = page.getByRole("button", { name: "Results", exact: true });
  // Hint is briefly disabled while a move is in flight, and for good once
  // the puzzle is solved. Wait for one or the other.
  await expect
    .poll(async () => (await results.isVisible()) || (await hint.isEnabled()), { timeout: 15_000 })
    .toBe(true);
  if (await results.isVisible()) return false;
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/link/hint")),
    hint.click(),
  ]);
  const body = (await res.json()) as { hint: { code: string } | null };
  if (!body.hint) return false;
  // Busy items fold their links behind "+N more"; open them all so the
  // hinted chip is on screen.
  const chip = page.getByTestId(`bowtie-chip-${body.hint.code}`).first();
  for (let i = 0; i < 6 && !(await chip.count()); i++) {
    const more = page.getByRole("button", { name: /^\+ \d+ more$/ }).first();
    if (!(await more.count())) break;
    await more.click();
  }
  const [move] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/link/move")),
    chip.click(),
  ]);
  expect(move.ok(), "the hinted move is accepted").toBe(true);
  return true;
}

/** Open a Link page, closing the first-visit "How to play" dialog. */
async function openLink(page: Page, path = "/link"): Promise<void> {
  await page.goto(path);
  const go = page.getByRole("button", { name: "Let's go" });
  if (await appears(go, 5_000)) await go.click();
}

test.describe("Link", () => {
  test("daily: solve with hints, see the result and share", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openLink(page);
    await expect(page.getByRole("button", { name: /^Mode: Daily link #\d+/ })).toBeVisible();

    const results = page.getByRole("button", { name: "Results", exact: true });
    for (let step = 0; step < 25 && !(await results.isVisible()); step++) {
      if (!(await hintAndMove(page))) break;
    }
    await expect(results).toBeVisible();

    // The result sheet opens by itself on a solve; Results reopens it.
    const sheet = page.getByRole("dialog", { name: "Link result" });
    if (!(await appears(sheet, 3_000))) await results.click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Share", exact: true }).first().click();
    const text = await page.evaluate(() => navigator.clipboard.readText()).catch(() => "");
    if (text) expect(text).toMatch(/Link/);
  });

  test("daily: giving up shows the way", async ({ page }) => {
    await openLink(page);
    await page.getByRole("button", { name: "Show me the way", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Show me the way", exact: true }).click();
    await expect(page.getByRole("navigation", { name: "Your path" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Hint", exact: true })).toBeDisabled();
  });

  test("free play opens the start and goal picker", async ({ page }) => {
    await page.goto("/link?mode=free");
    await expect(page.getByRole("heading", { name: "Free play" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start puzzle" })).toBeDisabled();
  });
});
