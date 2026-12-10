import { expect, test } from "@playwright/test";

test.describe("Explore and item pages", () => {
  test("explore: follow a link to another item", async ({ page }) => {
    await page.goto("/explore/water");
    const chip = page.locator('[data-testid^="bowtie-chip-"]').first();
    await expect(chip).toBeVisible();
    const before = page.url();
    await chip.click();
    await expect.poll(() => page.url()).not.toBe(before);
    await expect(page).toHaveURL(/\/explore\/[a-z0-9-]+$/);
  });

  test("explore shows the evidence for a link", async ({ page }) => {
    await page.goto("/explore/water");
    await page.getByRole("button", { name: /^Evidence for this link/ }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("item page renders the item", async ({ page }) => {
    await page.goto("/i/water");
    await expect(page.getByRole("heading", { name: /water/i }).first()).toBeVisible();
  });
});
