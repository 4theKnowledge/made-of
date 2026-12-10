import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // Contract tests need a running server: `npm run test:contract`.
    exclude: ["**/node_modules/**", "src/**/*.contract.test.ts"],
    environment: "node",
    passWithNoTests: false,
    testTimeout: 20_000,
  },
  resolve: {
    alias: {
      "@": new URL("./src", import.meta.url).pathname,
    },
  },
});
