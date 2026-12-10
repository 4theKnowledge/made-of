import { defineConfig } from "vitest/config";

/**
 * API contract tests (T-0498): HTTP against a running server at
 * CONTRACT_BASE_URL (default http://localhost:3000). See
 * src/contract/__tests__/harness.ts. Run with `just contract`.
 */
export default defineConfig({
  test: {
    include: ["src/**/*.contract.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Files share one dev server; run them one at a time so timing-based
    // checks (rate limits) aren't skewed by other files' load.
    fileParallelism: false,
  },
  resolve: {
    alias: {
      "@": new URL("./src", import.meta.url).pathname,
    },
  },
});
