// Production bundle for apps/server (T-0540): one CommonJS file in dist/,
// run with `node dist/index.js`. Same approach as scripts/build-scripts.mjs:
// esbuild follows the "@/*" imports into the root src/ (each file's nearest
// tsconfig maps them) and inlines the npm packages, so the runtime image
// needs no tsx, no TypeScript and no src/. Not wired into a deploy yet
// (runbook Phase 2d).

import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));

await build({
  absWorkingDir: here,
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  sourcemap: true,
  logLevel: "info",
  // Next must never end up in the server bundle; fail the build if a shared
  // module drags it in.
  plugins: [
    {
      // The `server-only` marker is a no-op in a server bundle (T-0553).
      name: "server-only",
      setup(b) {
        b.onResolve({ filter: /^server-only$/ }, () => ({
          path: fileURLToPath(new URL("src/server-only.ts", import.meta.url)),
        }));
      },
    },
    {
      name: "no-next",
      setup(b) {
        b.onResolve({ filter: /^next(\/|$)/ }, (args) => ({
          errors: [{ text: `apps/server must not import ${args.path} (from ${args.importer})` }],
        }));
      },
    },
  ],
});
