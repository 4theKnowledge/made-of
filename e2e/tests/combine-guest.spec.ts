import { expect, test } from "@playwright/test";
import { endRun, madeCount, openCombine, playCombines, scoreValue } from "../helpers/combine";

test.describe("Combine as a guest", () => {
  test("endless: combine, score, end the run, share text", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openCombine(page, "endless");
    expect(await scoreValue(page)).toBe(0);

    expect(await playCombines(page, 3), "made things").toBeGreaterThanOrEqual(3);
    await expect.poll(() => scoreValue(page)).toBeGreaterThan(0);

    await endRun(page);
    const over = page.getByRole("dialog", { name: "Run over" });
    await over.getByRole("button", { name: "Share", exact: true }).click();
    // Desktop browsers copy the share text; check it names the mode.
    const text = await page.evaluate(() => navigator.clipboard.readText()).catch(() => "");
    if (text) expect(text).toContain("Combine");
  });

  test("fast: plays and banks", async ({ page }) => {
    await openCombine(page, "fast");
    expect(await playCombines(page, 2)).toBeGreaterThanOrEqual(2);
    await expect.poll(() => scoreValue(page)).toBeGreaterThan(0);
    await endRun(page);
  });

  test("daily: start, play, and a reload resumes the same run", async ({ page }) => {
    await openCombine(page, "daily");
    expect(await playCombines(page, 2)).toBeGreaterThanOrEqual(2);
    const turns = await scoreValue(page);
    expect(turns, "the daily counts turns").toBeGreaterThan(0);
    const made = await madeCount(page);

    await page.reload();
    await expect(page.getByTestId("combine-score")).toBeVisible();
    // No second Start sheet: the run carries on where it was.
    await expect(page.getByRole("dialog", { name: "Start today's daily" })).toBeHidden();
    await expect.poll(() => scoreValue(page)).toBe(turns);
    expect(await madeCount(page)).toBe(made);
  });
});
