import { expect, test } from "@playwright/test";
import { endRun, openCombine, playCombines } from "../helpers/combine";
import type { APIResponse } from "@playwright/test";
import { deleteAccount, signIn, testEmail } from "../helpers/session";

/** `found` is a map of item id → first-found time. */
async function foundCount(res: APIResponse): Promise<number> {
  return Object.keys(((await res.json()) as { found?: Record<string, number> }).found ?? {}).length;
}

/**
 * Signed-in Combine: the run is registered on the server, and what the
 * player finds is saved to their collection. T-0462 was exactly this
 * breaking silently (no server run, so no checkpoints and no discoveries).
 */
test.describe("Combine signed in", () => {
  test.describe.configure({ timeout: 180_000 });

  test.afterEach(async ({ context, baseURL }, info) => {
    // E2E_KEEP_USERS=1 leaves the test account in place for debugging.
    if (process.env.E2E_KEEP_USERS || info.status === "skipped") return;
    await deleteAccount(context.request, baseURL!).catch((e) => console.warn(`cleanup: ${e}`));
  });

  test("endless run saves discoveries that survive a reload", async ({ page, context, baseURL }, info) => {
    // T-0507: on the phone project End run sometimes freezes the tab. Parked; remove when fixed.
    test.fixme(info.project.name === "phone", "T-0507: End run can freeze the tab on phone");
    await signIn(context, baseURL!, testEmail("endless"));
    {
      await openCombine(page, "endless");
      // A signed-in endless run registers a server run.
      await expect
        .poll(async () => (await (await context.request.get("/api/combine/runs/active")).json()).runs?.length ?? 0)
        .toBeGreaterThan(0);

      expect(await playCombines(page, 3)).toBeGreaterThanOrEqual(3);
      await endRun(page);

      // Discoveries are written to the endless collection...
      await expect
        .poll(async () => foundCount(await context.request.get("/api/combine/collection?scope=endless")))
        .toBeGreaterThan(0);

      // ...and are still there after a reload of the page.
      await page.reload();
      await expect(page.getByTestId("combine-score")).toBeVisible();
      const found = await foundCount(await context.request.get("/api/combine/collection?scope=endless"));
      expect(found).toBeGreaterThan(0);

      // The account's stats count the same discoveries.
      const stats = await (await context.request.get("/api/account/stats")).json();
      expect(stats.combine.byScope.endless.total).toBe(found);
    }
  });
});
