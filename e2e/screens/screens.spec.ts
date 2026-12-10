import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { appears, dismissTutorialNudge, endRun, playCombines } from "../helpers/combine";
import { hintAndMove } from "../helpers/link";
import { deleteAccount, signIn } from "../helpers/session";

/**
 * Screen captures (T-0500), on demand, into screens/out/ (gitignored). For
 * checking the native rebuild keeps each screen's composition: point
 * E2E_BASE_URL at either app. See playwright.screens.config.ts.
 *
 * Kept repeatable where the app allows it:
 * - Combine runs start from a fixed seed through the dev-only x-dev-seed
 *   header (src/lib/dev-gate.ts), and the same moves follow from it.
 * - Link uses free play with a fixed start and goal, not today's daily.
 * - Math.random is seeded in the page.
 * - What still changes by the day (today's puzzles, dates, the account's
 *   address) is masked.
 */

const WIDTHS = [
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
] as const;
const SCHEMES = ["light", "dark"] as const;
const SEED = "424242";
const ACCOUNT = "screens-baseline@example.test";

const SEEDED_RANDOM = `(() => {
  let s = 0x2545f491;
  Math.random = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
})();`;

function devKey(): string {
  const key = process.env.DEV_LOGIN_KEY;
  if (!key) throw new Error("DEV_LOGIN_KEY is not set. Run with `just screens`.");
  return key;
}

async function newContext(browser: Browser, headers: Record<string, string> = {}): Promise<BrowserContext> {
  const context = await browser.newContext({ extraHTTPHeaders: headers });
  await context.addInitScript(SEEDED_RANDOM);
  return context;
}

/** Hides dev-only chrome (the Next.js dev-tools badge) in every capture. */
const CAPTURE_CSS = readFileSync(join(__dirname, "screenshot.css"), "utf8");
const OUT = join(__dirname, "out");

/** Capture the current page at every width, light and dark, into out/. */
async function shoot(
  page: Page,
  view: string,
  opts: { fullPage?: boolean; mask?: (page: Page) => Locator[] } = {},
): Promise<void> {
  // No hover or focus states (tooltips) from the last click.
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (const size of WIDTHS) {
    await page.setViewportSize(size);
    for (const colorScheme of SCHEMES) {
      await page.emulateMedia({ colorScheme });
      // Let layout and fonts settle after the resize or scheme flip.
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      await page.screenshot({
        path: join(OUT, view, `${size.width}-${colorScheme}.png`),
        fullPage: opts.fullPage,
        mask: opts.mask?.(page),
        animations: "disabled",
        caret: "hide",
        style: CAPTURE_CSS,
      });
    }
  }
  await page.setViewportSize(WIDTHS[2]);
  await page.emulateMedia({ colorScheme: "light" });
}

/** Close Combine's "tap to close" toasts (discoveries, level ups) so they
 *  don't cover the board. */
async function closeToasts(page: Page): Promise<void> {
  const toast = page.getByText(/· tap to close$/i).first();
  for (let i = 0; i < 6 && (await appears(toast, 1_500)); i++) await toast.click();
}

test.describe.configure({ mode: "serial" });

test.describe("guest", () => {
  let context: BrowserContext;
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    context = await newContext(browser);
    page = await context.newPage();
  });
  test.afterAll(async () => context.close());

  test("home", async () => {
    await page.goto("/");
    // Masked: the hero chain animates on timers (record it as a video for
    // the rebuild), and today's Link puzzle changes daily.
    await shoot(page, "home", {
      fullPage: true,
      mask: (p) => [p.locator(".heroChainH"), p.locator(".modeCard-today")],
    });
  });

  test("item page", async () => {
    await page.goto("/i/bread");
    await shoot(page, "item", { fullPage: true });
  });

  test("Link board and result", async () => {
    await page.goto("/link?mode=free");
    const go = page.getByRole("button", { name: "Let's go" });
    for (const [field, name] of [["Start", "bread"], ["Goal", "sand"]] as const) {
      await page.getByRole("searchbox", { name: field }).fill(name);
      await page.getByRole("option", { name, exact: true }).click();
    }
    await page.getByRole("button", { name: "Start puzzle" }).click();
    // The first board opens "How to play".
    if (await appears(go, 5_000)) await go.click();
    await expect(go).toBeHidden();
    await expect(page.getByRole("button", { name: "Hint", exact: true })).toBeVisible();
    await shoot(page, "link-board");

    const results = page.getByRole("button", { name: "Results", exact: true });
    for (let step = 0; step < 12 && !(await results.isVisible()); step++) {
      if (!(await hintAndMove(page))) break;
    }
    const sheet = page.getByRole("dialog", { name: "Link result" });
    if (!(await appears(sheet, 3_000))) await results.click();
    await expect(sheet).toBeVisible();
    await shoot(page, "link-result");
  });
});

test.describe("signed in", () => {
  let context: BrowserContext;
  let page: Page;
  test.beforeAll(async ({ browser, baseURL }) => {
    context = await newContext(browser, { "x-dev-key": devKey(), "x-dev-seed": SEED });
    await signIn(context, baseURL!, ACCOUNT);
    // Start from an empty account, whatever an earlier run left behind.
    await deleteAccount(context.request, baseURL!);
    await signIn(context, baseURL!, ACCOUNT);
    page = await context.newPage();
  });
  test.afterAll(async ({ baseURL }) => {
    await deleteAccount(context.request, baseURL!).catch(() => {});
    await context.close();
  });

  test("Combine board mid-run", async () => {
    // Play only once the server's seeded run is in: a move before that
    // keeps the client's own board instead (T-0462).
    const started = page.waitForResponse((r) => r.url().endsWith("/api/combine/runs/start") && r.ok());
    await page.goto("/combine?m=endless&t=everything");
    expect(((await (await started).json()) as { seed: number }).seed).toBe(Number(SEED));
    await expect(page.getByTestId("combine-score")).toBeVisible();
    await dismissTutorialNudge(page);
    await expect(page.getByTestId("combine-tray-0")).toBeVisible();
    expect(await playCombines(page, 4)).toBeGreaterThanOrEqual(4);
    await closeToasts(page);
    await shoot(page, "combine-board");
  });

  test("journey sheet", async () => {
    await page.getByRole("button", { name: /^(Chapter|Level) \d+.*Tap for details\.$/ }).click();
    const sheet = page.getByRole("dialog").last();
    await expect(sheet).toBeVisible();
    await shoot(page, "combine-journey");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });

  test("collection book", async () => {
    await page.getByTestId("combine-more").click();
    await page.getByRole("button", { name: "Open collection" }).click();
    const book = page.getByRole("dialog").last();
    await expect(book).toBeVisible();
    await shoot(page, "combine-collection");
    await page.keyboard.press("Escape");
    await expect(book).toBeHidden();
  });

  test("game over", async () => {
    await endRun(page);
    // A first game over offers the tutorial, a beat after the card.
    // A first game over also shows the tutorial nudge, under the sheet's
    // scrim where it can't be tapped (T-0520). Captured as the app is today.
    await shoot(page, "combine-game-over");
  });

  test("account", async () => {
    await page.goto("/account");
    await shoot(page, "account", {
      fullPage: true,
      mask: (p) => [p.getByText(ACCOUNT), p.getByText(/^\d{1,2}\/\d{1,2}\/\d{4}$/)],
    });
  });
});
