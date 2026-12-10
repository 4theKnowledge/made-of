import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end golden paths (T-0497, runbook Phase 1a).
 *
 * Runs on the host against an app that is already running (docker compose
 * or `npm run dev`). E2E_BASE_URL picks the target, so the same suite can
 * point at the Expo web app later. See README.md.
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "./tests",
  // The dev server compiles routes on first hit; give it room.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
});
