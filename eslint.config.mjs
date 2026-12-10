import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({ baseDirectory: import.meta.dirname });

/** Node built-ins without the `node:` prefix (the prefixed form is caught
 *  by the `node:*` pattern below). */
const NODE_BUILTINS = [
  "assert", "buffer", "child_process", "crypto", "events", "fs", "fs/promises",
  "http", "https", "net", "os", "path", "process", "stream", "url", "util", "zlib",
];

const CORE_FENCE =
  "packages/core is shared by the server, the web and the native app: keep it pure (T-0539). Put platform needs behind an interface the caller passes in.";
const CONTRACT_FENCE =
  "packages/contract is shared by the server, the web and the native app (its apiClient runs on all three): keep it platform-neutral (T-0568). Put platform needs (cookies, storage) behind ApiAuth.";

/** The shared packages' fence: no Next, no DOM, no Node, no app code. */
const packageFence = (message) => ({
  "no-restricted-imports": [
    "error",
    {
      paths: NODE_BUILTINS.map((name) => ({ name, message })),
      patterns: [
        { group: ["next", "next/*"], message },
        { group: ["react-dom", "react-dom/*"], message },
        { group: ["@/*"], message },
        { group: ["node:*"], message },
        { regex: "^(\\.\\./){3,}", message },
      ],
    },
  ],
  "no-restricted-globals": [
    "error",
    ...["window", "document", "navigator", "localStorage", "sessionStorage", "Buffer", "process"].map(
      (name) => ({ name, message }),
    ),
  ],
});

export default [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: ["node_modules", ".next", "drizzle", "coverage", "e2e", "apps/server/dist"],
  },
  // apps/server runs without Next (T-0540). Its build (apps/server/build.mjs)
  // also fails if anything it imports from src/ pulls Next in.
  {
    files: ["apps/server/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["next", "next/*"],
              message: "apps/server must not depend on Next; share framework-free code from src/ instead.",
            },
          ],
        },
      ],
    },
  },
  // The shared core's fence (React Native port runbook, Phase 2b): no
  // Next, no DOM, no Node, no app code (`@/…` is the Next app's src/).
  {
    files: ["packages/core/**/*.ts"],
    rules: packageFence(CORE_FENCE),
  },
  // Same fence for the contract and its typed client (T-0568).
  {
    files: ["packages/contract/**/*.ts"],
    rules: packageFence(CONTRACT_FENCE),
  },
];
