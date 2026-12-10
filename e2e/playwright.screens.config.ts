import { defineConfig, devices } from "@playwright/test";

/**
 * Screen captures (T-0500, runbook Phase 1d), on demand. Each view is shot
 * at 375, 768 and 1280 px, in light and dark, into screens/out/ (gitignored),
 * from one page per account, so the games are played once. Nothing is
 * committed or compared: the current app stays runnable (and in git), so
 * capture it and the Expo web build side by side when you need to check a
 * screen's composition. Not part of `just e2e` or CI. See README.md.
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "./screens",
  timeout: 5 * 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["html", { open: "never", outputFolder: "screens-report" }]],
  outputDir: "screens-results",
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    trace: "retain-on-failure",
    actionTimeout: 20_000,
    // Same dates and "Times use …" on every machine.
    timezoneId: "UTC",
    locale: "en-US",
  },
});
