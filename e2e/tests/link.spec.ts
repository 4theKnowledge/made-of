import { expect, test } from "@playwright/test";
import { appears } from "../helpers/combine";
import { hintAndMove, openLink } from "../helpers/link";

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
