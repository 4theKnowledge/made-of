import { expect, test } from "@playwright/test";
import { appears, dismissTutorialNudge, endRun, madeCount, openCombine, playCombines, scoreValue } from "../helpers/combine";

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

  test("fast is retired: ?m=fast lands on endless and the picker offers no Fast (T-0582)", async ({ page }) => {
    await page.goto("/combine?m=fast&t=everything");
    await expect(page.getByTestId("combine-score")).toBeVisible();
    await dismissTutorialNudge(page);
    // The top "New to Combine?" banner sits over the mode button until waved off.
    const banner = page.getByRole("button", { name: "Dismiss tutorial nudge" });
    if (await appears(banner, 5_000)) await banner.click();
    const modeButton = page.getByRole("button", { name: /^Theme: Endless/ });
    await expect(modeButton).toBeVisible();
    await modeButton.click();
    const modes = page.getByRole("radiogroup", { name: "Mode" });
    await expect(modes.getByRole("radio", { name: /^Mode: Endless/ })).toBeVisible();
    await expect(modes.getByRole("radio", { name: /^Mode: Fast/ })).toHaveCount(0);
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
