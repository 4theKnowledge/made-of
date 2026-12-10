import { expect, type Page } from "@playwright/test";
import { appears } from "./combine";

/**
 * Solve a Link puzzle the way a player leaning on hints would: ask for a
 * hint, tap the item it names, repeat. The hint comes from the server, so
 * this also checks hints and moves agree on the path without the test
 * ever seeing the answer.
 */
export async function hintAndMove(page: Page): Promise<boolean> {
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
export async function openLink(page: Page, path = "/link"): Promise<void> {
  await page.goto(path);
  const go = page.getByRole("button", { name: "Let's go" });
  if (await appears(go, 5_000)) await go.click();
}
