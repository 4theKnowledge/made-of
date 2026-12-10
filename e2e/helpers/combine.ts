import { expect, type Locator, type Page } from "@playwright/test";

/** Wait up to `ms` for a locator to show; false if it never does.
 *  (Locator.isVisible() does not wait, whatever timeout it is given.) */
export async function appears(locator: Locator, ms: number): Promise<boolean> {
  return locator
    .first()
    .waitFor({ state: "visible", timeout: ms })
    .then(() => true)
    .catch(() => false);
}

/**
 * Combine helpers. They drive the board the way a player using a screen
 * reader would: pick a tray tile, then look for a cell whose label says
 * "Placing here makes …". No recipe knowledge, no app internals, so the
 * same helpers work on any client that keeps those labels and test ids.
 */

/** Fast is retired (T-0582): /combine ignores ?m=fast. */
export type CombineMode = "endless" | "daily";

export async function openCombine(page: Page, mode: CombineMode, theme = "everything"): Promise<void> {
  await page.goto(`/combine?m=${mode}&t=${theme}`);
  await expect(page.getByTestId("combine-score")).toBeVisible();
  await dismissTutorialNudge(page);
  if (mode === "daily") {
    // A fresh daily asks for Start; a resumed one goes straight to the board.
    const start = page.getByRole("dialog", { name: "Start today's daily" });
    if (await appears(start, 8_000)) {
      // The intro (T-0582) counts the core list but never shows its items.
      await expect(start.getByText(/^Find the \d+ core items?$/)).toBeVisible();
      await expect(start.locator(".cbmanifest")).toHaveCount(0);
      await start.getByRole("button", { name: "Start", exact: true }).click();
      await expect(start).toBeHidden();
    }
  }
  await expect(page.getByTestId("combine-tray-0")).toBeVisible();
}

export async function dismissTutorialNudge(page: Page): Promise<void> {
  const notNow = page.getByRole("button", { name: "Not now" });
  if (await appears(notNow, 2_000)) await notNow.click();
}

/** The number shown in the score box (score, or turns on a daily). */
export async function scoreValue(page: Page): Promise<number> {
  const text = await page.getByTestId("combine-score").locator("b").innerText();
  return Number(text.replace(/[^0-9]/g, ""));
}

async function traySlots(page: Page): Promise<number[]> {
  const slots: number[] = [];
  for (let i = 0; i < 8; i++) {
    if (await page.getByTestId(`combine-tray-${i}`).count()) slots.push(i);
  }
  return slots;
}

async function centre(page: Page, testId: string): Promise<{ x: number; y: number }> {
  const el = page.getByTestId(testId);
  await el.scrollIntoViewIfNeeded();
  const box = await el.boundingBox();
  if (!box) throw new Error(`${testId} has no box`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * Pick up a tray tile by dragging it a little (past the 7px drag
 * threshold), which selects it and labels the cells it combines with.
 */
async function pickUp(page: Page, slot: number): Promise<{ x: number; y: number }> {
  const from = await centre(page, `combine-tray-${slot}`);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y - 12, { steps: 3 });
  return from;
}

async function dropOn(page: Page, testId: string): Promise<void> {
  const to = await centre(page, testId);
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

async function putBack(page: Page, from: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y, { steps: 3 });
  await page.mouse.up();
}

/**
 * Make one combine if the board allows it: pick up each tray tile in turn
 * and drop it on the first cell that says it makes something. Returns the
 * name of what was made, or null if no tray tile combines anywhere.
 */
export async function makeCombine(page: Page): Promise<string | null> {
  for (const slot of await traySlots(page)) {
    const from = await pickUp(page, slot);
    const target = page.locator('[data-testid^="combine-cell-"][aria-label^="Empty. Placing here makes "]').first();
    if (await target.count()) {
      const label = (await target.getAttribute("aria-label")) ?? "";
      const id = (await target.getAttribute("data-testid"))!;
      await dropOn(page, id);
      return label.replace("Empty. Placing here makes ", "");
    }
    await putBack(page, from);
  }
  return null;
}

/** Drop the first tray tile on the first empty cell (no combine). */
export async function placeAnywhere(page: Page): Promise<boolean> {
  const slots = await traySlots(page);
  if (!slots.length) return false;
  const from = await pickUp(page, slots[0]);
  const empty = page.locator('[data-testid^="combine-cell-"][aria-label^="Empty"]').first();
  if (!(await empty.count())) {
    await putBack(page, from);
    return false;
  }
  await dropOn(page, (await empty.getAttribute("data-testid"))!);
  return true;
}

/** How many things this run has made, from the history row's label. */
export async function madeCount(page: Page): Promise<number> {
  // Fast mode: "Made this run: N". Endless and daily keep a history:
  // "History: N items, M made, …".
  const label = await page
    .getByLabel(/^(Made this run: \d+|History: .* made)/)
    .first()
    .getAttribute("aria-label");
  const m = /Made this run: (\d+)/.exec(label ?? "") ?? /(\d+) made/.exec(label ?? "");
  return Number(m?.[1] ?? 0);
}

/**
 * Play until the run has made `count` things, combining when a tray tile
 * says it can and otherwise placing tiles to build the board. Returns the
 * run's made count at the end.
 */
export async function playCombines(page: Page, count: number, maxTurns = 80): Promise<number> {
  for (let turn = 0; turn < maxTurns && (await madeCount(page)) < count; turn++) {
    if (await page.getByRole("dialog", { name: "Run over" }).isVisible().catch(() => false)) break;
    if (!(await makeCombine(page)) && !(await placeAnywhere(page))) break;
    await resolveChoice(page);
  }
  return madeCount(page);
}

/** If a recipe offers a choice of outputs, take the first. */
async function resolveChoice(page: Page): Promise<void> {
  const picker = page.getByRole("dialog", { name: /^Pick (which recipe to combine|what to make)$/ });
  if (await appears(picker, 500)) {
    await picker.getByRole("button").first().click();
  }
}

export async function endRun(page: Page): Promise<void> {
  await page.getByTestId("combine-more").click();
  await page.getByRole("button", { name: "End run and bank score" }).click();
  await page.getByRole("button", { name: "End run", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Run over" })).toBeVisible();
}
