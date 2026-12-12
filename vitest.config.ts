import { defineConfig } from "vitest/config";

/**
 * Coverage gate (T-0501, React Native port runbook §1e). `npm run
 * test:coverage` runs the unit suite with v8 coverage over the code that
 * moves into the shared core and the standalone server, and CI fails if
 * any area drops below its floor.
 *
 * Left out on purpose (see `coverage.exclude`):
 *   - DB-bound modules (`*-db.ts`, run-store, run-merge, season,
 *     completion-impact, graph load/live/link-runs/link-schedule): nearly
 *     every line is a Drizzle query. Their pure helpers are unit-tested;
 *     the queries run over HTTP in the contract suite (`just contract`),
 *     which is not part of this run.
 *   - Better Auth wiring (lib/auth.ts, session.ts, auth-client.ts,
 *     admin.ts): needs Postgres and the Next request runtime. Contract-tested.
 *   - Client-only code (React hooks `use*.ts`, combine/storage.ts
 *     localStorage, combine/audio): the native app brings its own.
 *   - OG image routes (src/app/{combine,link}/og): Next ImageResponse
 *     runtime. Their wording comes from the share-card modules, which are in.
 *
 * Ratchet: each floor is the measured number rounded down to a whole
 * percent. When a change lifts an area, raise its floor in the same commit
 * (run `npm run test:coverage`, read coverage/coverage-summary.json or the
 * HTML report in coverage/index.html). Never lower a floor to turn a build
 * green; add tests instead. `thresholds.autoUpdate` stays off: it rewrites
 * this file on every local run, which makes noisy diffs.
 */

/** Combine run engine: reducer, dealer, recipes, missions, progression,
 *  daily rules, manifest solver, replay, progress writer. The Combine
 *  modules that moved to packages/core (T-0539: share, share-card,
 *  daily-window, move-view, types) stay in this area, and so does the
 *  engine itself (packages/core/src/combine/engine, T-0645). */
const CORE = "{src,packages/core/src}/combine/{*,engine/*}.ts";
/** Share text, links and card wording (Combine + Link). The web's share
 *  sheet stayed in src/combine/share.ts; the rest is in packages/core. */
const SHARE =
  "{src/combine/share,packages/core/src/combine/share,packages/core/src/combine/share-card,packages/core/src/link/share-card}.ts";
/** Everything else in the shared core (taxonomy, link labels, pictogram
 *  sanitiser, Link/Explore shapes). Counted in the global floor only. */
const SHARED = "packages/core/src/**/*.ts";
/** Link puzzle rules, item codes, snapshot, explore/craft graph queries. */
const GRAPH = "src/graph/*.ts";
/** Auth and request gating: origin lock, dev login gate, anon sessions,
 *  client IP, safe redirects, unsubscribe tokens, rate limits. */
const AUTH =
  "src/{middleware,lib/request-rules,lib/dev-gate,lib/auth-ip,lib/anon-session,lib/anon-cookie,lib/safe-next,lib/notifications/token,api/rate-limit}.ts";
/** Leaderboard stats (Combine/Craft/Link). Counted in the global floor only. */
const STATS = "src/lib/stats/{combine,craft,link}.ts";
/** The API server (apps/server) and the route handlers it shares with the
 *  Next route files (src/api, T-0548), the cron handlers (src/api/internal)
 *  and the admin gate (T-0553), and the account, sign-in, dev sign-in and
 *  small routes (T-0567). Its entry (index.ts: listen, signals) and
 *  test fixture are left out. The admin handler bodies (src/api/admin) are
 *  DB-bound like the modules below: their role checks are unit-tested route
 *  by route (apps/server/src/admin.test.ts), their queries run in the
 *  contract and admin e2e suites. */
const SERVER =
  "{apps/server/src/{app,forward,gates,proxied,routes/*},src/api/{link,path-evidence,respond,account,account/*,items/*,internal/**/*,feedback,version,banners/*,notifications/*,sign-in/*,dev/*,auth/*,me/**/*},src/lib/{request-session,admin-guard}}.ts";

const floor = (lines: number, functions: number, branches: number) => ({
  lines,
  statements: lines,
  functions,
  branches,
});

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "packages/*/src/**/*.test.ts", "apps/server/src/**/*.test.ts"],
    // Contract tests need a running server: `npm run test:contract`.
    exclude: ["**/node_modules/**", "src/**/*.contract.test.ts"],
    environment: "node",
    passWithNoTests: false,
    testTimeout: 20_000,
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "html", "json-summary"],
      reportsDirectory: "coverage",
      include: [CORE, SHARE, SHARED, GRAPH, AUTH, STATS, SERVER],
      exclude: [
        "**/*.test.ts",
        "**/__tests__/**",
        // DB-bound, contract-tested.
        "src/combine/*-db.ts",
        "src/combine/{run-store,run-merge,season,completion-impact}.ts",
        "src/graph/{load,live,live-sync,link-runs,link-schedule}.ts",
        "src/api/admin/**",
        // Client-only.
        "src/combine/use*.ts",
        "src/combine/storage.ts",
      ],
      // Measured 2026-12-10 (lines/statements, functions, branches):
      //   all 92.4 / 85.6 / 89.8    core 93.9 / 86.0 / 90.7
      //   share 99.5 / 97.7 / 85.0  graph 84.1 / 78.2 / 81.2
      //   auth 85.4 / 84.6 / 91.1
      //   server 99.4 / 100 / 91.8 (T-0553)
      thresholds: {
        ...floor(92, 85, 89),
        // One point of slack where the margin was a hair (core functions
        // 86.0, auth branches 91.1), so one new helper doesn't fail CI.
        [CORE]: floor(93, 85, 90),
        [SHARE]: floor(99, 97, 84),
        [GRAPH]: floor(84, 78, 81),
        [AUTH]: floor(85, 84, 90),
        [SERVER]: floor(99, 99, 91),
      },
    },
  },
  resolve: {
    alias: {
      "@": new URL("./src", import.meta.url).pathname,
      // Next resolves the `server-only` marker itself; outside Next it's a
      // no-op (apps/server/src/server-only.ts, T-0553).
      "server-only": new URL("./apps/server/src/server-only.ts", import.meta.url).pathname,
    },
  },
});
