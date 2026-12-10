/**
 * Stand-in for the `server-only` marker package (T-0553). A few shared
 * modules (email, notifications, analytics) import "server-only" so a
 * client component can't pull them into a browser bundle; Next resolves it
 * itself. Everything in apps/server is server code, so here the import is
 * a no-op: tsconfig.json maps it here for tsx and tsc, build.mjs for
 * esbuild, and vitest.config.ts for the tests.
 */
export {};
