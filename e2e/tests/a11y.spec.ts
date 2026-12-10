import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { dismissTutorialNudge } from "../helpers/combine";

/**
 * Accessibility smoke checks (axe). They fail on critical issues only and
 * attach the full report, so the bar can be raised once the backlog of
 * lesser findings is worked down.
 */
/** Known critical findings, each with the task that will fix it. Remove
 *  an entry when its task lands; anything new still fails. */
const KNOWN_CRITICAL: Record<string, string[]> = {
  combine: ["aria-required-children"], // T-0506: board is role=grid without rows/cells
};

const pages: Array<{ name: string; path: string; ready?: (p: import("@playwright/test").Page) => Promise<void> }> = [
  { name: "home", path: "/" },
  { name: "combine", path: "/combine?m=endless&t=everything", ready: dismissTutorialNudge },
  { name: "link", path: "/link" },
  { name: "item page", path: "/i/water" },
  { name: "explore", path: "/explore/water" },
  { name: "pricing", path: "/pricing" },
];

for (const p of pages) {
  test(`axe: ${p.name}`, async ({ page }, info) => {
    await page.goto(p.path);
    await page.waitForLoadState("load");
    if (p.ready) await p.ready(page);
    const result = await new AxeBuilder({ page }).analyze();
    await info.attach("axe.json", { body: JSON.stringify(result.violations, null, 2), contentType: "application/json" });
    const summary = result.violations.map((v) => `${v.impact}: ${v.id} (${v.nodes.length})`);
    if (summary.length) console.log(`${p.name}: ${summary.join(", ")}`);
    const known = KNOWN_CRITICAL[p.name] ?? [];
    const critical = result.violations.filter((v) => v.impact === "critical").map((v) => v.id);
    expect(critical.filter((id) => !known.includes(id)), "new critical accessibility issues").toEqual([]);
  });
}
