# Made Of

Made Of is a web app that shows what anything is made of, traced all the way back to the big bang, with sourced evidence for every link. It has three modes:

- **Daily link** puzzle (`/link`)
- **Explore** — bowtie view at `/i/[slug]` and `/explore/[slug]`
- **Combine** (`/combine`), a tile-combining mode

**From scratch / Craft (`/craft`) is dropped** (T-0514): unlinked from the nav and home, not ported to the native app, removed in the runbook's Phase 7. Don't build on it.

### Combine, in short

- Combine is a **high-score game first**. Each run has a score; `account/stats` leaderboards and the Combine total/best are what players care about. The item collection and discovery badges are a progression aid along the way, not the goal.
- Combine has multiple themes (Everything and Everyday today, more later) plus a daily puzzle under the same board. All endless themes share one lifetime collection; the daily puzzle has **its own** collection so endless grinding can't walk a daily into pre-unlocked items. Scope lives on `combine_discoveries.scope` (`endless` | `daily`); existing rows were backfilled to `endless`.
- Finished-run records go to `progress` with `kind='combine'`, `ref=<theme>`, and `result.daily=<day key>` for daily runs. Future daily leaderboards filter on `result.daily`.
- **The daily has a core list and an optional bonus row** (T-0383). Finding every core item wins. The leaderboard ranks on turns at core completion; bonus items (harder, drawn from the top of the difficulty range) score nothing and only break ties after turns (T-0385), so the run can carry on after the core at no cost until the player banks it. Lists are built by `src/combine/manifest-solver.ts` from per-item solve rates that are cached in `combine_difficulty`. Predeploy measures them for the active daily theme (`scripts/compute-daily-difficulty.ts`: time-budgeted, never fails the deploy); KB edits between deploys re-measure only items whose recipe chain changed, in the background. Admin lives at `/admin/combine/daily`; the nightly cron fills missing days.
- **Theme membership is in Postgres** (`combine_themes` + `item_combine_themes`). Admins curate it from `/admin/combine/themes`. The `combine-exclude` tag still trumps membership as a safety net.
- **Progression is chapter-based** (log-scaled thresholds against cumulative unique discoveries) with a reachability-driven dealer (tiles unlock as the player discovers their partners), dealer temperature (discovered tiles down-weighted 0.2× so fresh tiles get airtime), and occupancy-scaled crumble (idle tiles die faster as the board fills). See `docs/07_11_2026-PROGRESSION.html` for the spec.

## Current state

- The app is built. The prototype port is done and the HTML reference file was removed; **the DB is authoritative** for all content, with `src/data/*.data.ts` seeding fresh databases.
- Admin surfaces at `/admin`:
  - `/admin/tree` — hierarchical disclosure list of all items with inline CRUD on links, recipes, and items; filters, flat view, bulk edit.
  - `/admin/kinds` — manage the vocabulary of what an item *is*.
  - `/admin/combine/themes` — manage Combine themes with a reachability validator.
  - `/admin/kb` — knowledge-base proposals: the KB MCP's agents never write, they file proposals here for an admin to approve or reject (T-0689, `docs/12_12_2026-KB-MCP-PLAYBOOK.md` section 5).
  - `/admin/items/[id]` — dedicated per-item editor (full form) still available alongside the modal.
- `docs/29_10_2026-IMPLEMENTATION.md` is historical: it was the original build plan. Treat it as context, not as a to-do list.
- **Docs layout.** Every file under `docs/` is named `DD_MM_YYYY-<NAME>.<ext>`, dated by when it was created. Live specs and references sit in `docs/`; finished or superseded docs move to `docs/archived/`; operational how-tos (setup, revive, deploy steps) go in `docs/runbooks/`, and retired runbooks in `docs/runbooks/archive/`. Update in-repo references when you move one.

## READ FIRST: How to handle requests

**Route every repo-changing request through the pm store.** Before you touch code for a user request that edits, refactors, adds a mode/admin surface/puzzle, changes docs, or modifies the schema:

1. `add_task` (assignee=claude).
2. `update_task` → `in_progress`.
3. **`add_comment` with the approach** — what files/routes/tables you plan to touch, key decisions, tradeoffs.
4. Do the work.
5. **`add_comment` with the landing summary** — what actually changed (files:lines), notable follow-ups, any tests skipped/blocked.
6. `update_task` → `done` + `append_changelog` (if user-visible or a decision). **Pushed work is done only once CI is green** for its commit: the staged snapshot passed `just ci` before the push, and every deploy it started succeeded (T-0697; `pm/ways_of_working.md`, "Done means green"). Until then it stays `in_progress`.
7. **If the task finishes a runbook step or phase**, append ` [DONE]` to that heading in the runbook and update its `Status:` line, in the same change. A phase gets `[DONE]` only when its exit criteria are met.

Comments are load-bearing, not optional. A status flip + one-line changelog does not carry enough context — future work reads the task record. File the task from the first message of the request; do not start work and file retroactively.

- **Exempt:** pure Q&A, reads, explanations, or one-off investigation with no repo change.
- **"Just add it" escape:** if the user says "just add it", "file it", "log it", "don't work on it yet" (or similar), only create the task and stop.
- **Workflow reference:** `pm/ways_of_working.md` (status conventions, `assignee=claude`, MCP restart, review-tracking).
- **Don't clear `needs_review`.** `add_comment` and `status=done` auto-flag it — that's the user's inbox signal. Only the user clears it.

## How to work

- Match the app's existing look, copy, and interactions when adding features; don't redesign without reason.
- **For the native app (`apps/app`), follow `docs/11_12_2026-APP-DESIGN.md`**, the app's design spec: sheets, menus, headers, tiles, lists, motion and checks. Fold every new app design decision into it in the same change.
- **Follow `docs/10_12_2026-WAYS-OF-WORKING.md`** for app conventions. In particular, anything a player sees outside the app (share text, link previews, emails, email images) gets a preview in admin, in the same task: `/admin/share` for shares and OG images, `/admin/email` for emails.
- Write tests for graph functions (neighbours, path, everything-it-takes, recipe switching, daily moves) before porting UI, using cases the tests already cover.
- Ask before adding a paid service, or before changing pricing, privacy behaviour, or what is publicly visible.

## Hard rules

- **Never send the whole graph to the browser.** Each response holds at most one item's neighbourhood. `/api/items/:id/everything` is the only exception, and it is paid only.
- **Daily answers stay on the server.** Every move is checked server-side; the answer path is never sent to the client. For speed, the native app predicts Combine moves (T-0647, your call, 12 Dec 2026): it gets only the recipes within reach of the tiles in play and a state with the rng blinded, never the seed or the whole theme; the server deals, makes every random choice and keeps the record. See `docs/runbooks/12_12_2026-COMBINE-PREDICTION.md`.
- **Entitlements are enforced on the server.** The UI only hides what the server already blocks.
- **Only `status = live` content is public.** Canary links (`is_canary`) appear only in API responses, never on item pages, the sitemap or `llms.txt`.
- **No child data.** No child profiles in Phase 1. Never enable session replay or set person properties on any future child profile.
- **Analytics go through the typed `track()` helper.** Identify users by their Better Auth user id only, never email or name.
- **Crawlers:** allow search engines and AI search or citation crawlers on item pages; block AI training crawlers; block `/api/` and `/admin/` for all.
- **Never end a player's run for a change that doesn't affect play.** Combine engine changes come in two kinds, and both constants live in `src/combine/engine.ts`:
  - **Breaking: bump `ENGINE_VERSION`.** Anything that changes scoring, RNG draws, dealer bias, recipe resolution, legal moves, or any state the reducer reads to play. In-flight runs on the old version are ended and banked (below), so use this only when continuing them would re-score them. Pure refactors that leave reducer output byte-identical need neither bump. A bump also changes `APP_ENGINE_VERSION` in `apps/app/src/lib/engine-version.ts` (a test keeps them equal) and ships an EAS Update, which the app pulls when the engines differ (T-0578).
  - **Either kind ships an EAS Update in the same change** (T-0647): the app predicts moves with its bundled engine. An app on an older engine predicts wrongly and adopts the server's answer each time (correct, but janky). Keep `rng.blind` (device prediction) out of server play: the fixtures must not change.
  - **Content edits end no run** (T-0767). Each run is pinned to the theme bundle it started on (`src/combine/bundle-pin.ts`, `combine_runs.bundle_key`) and every move replays on it, so KB approvals and admin edits reach new runs only. A route that replays or answers for a run gets its bundle from `bundleForStoredRun(run)`, never the live one. Only theme-level changes (deleting or unpublishing a theme, its closure config) still end runs.
  - **Additive: raise `ENGINE_REVISION`, not `ENGINE_VERSION`.** A field the reducer records but never reads for play (e.g. T-0580's `historyLevel`). Make it optional, load older states without it, and add a test that a run replays identically with the field stripped. The recorded-run fixtures may differ only by the new field; if anything else changes, it is breaking. In-flight runs carry on.
- **When you bump `ENGINE_VERSION`** (a breaking change): server runs are stamped with it and replay rejects mismatches. Forgetting this lets a deploy silently re-score in-flight runs. The recorded-run fixtures (`npm run fixtures:record`, T-0499) catch any change in reducer output; regenerate them in the same commit as the bump. Stale-engine `combine_runs` rows are auto-invalidated three ways: proactively at deploy time (`scripts/invalidate-stale-combine-runs.ts` in predeploy, T-0316), lazily on read (`getActiveRun` / `listActiveRuns`), and defensively on finish (the `/finish` route rescues a stored-over run instead of 409ing — T-0315). Together these guarantee a player who finishes a run always lands on the leaderboard, even if the engine bumped mid-run or checkpoints drifted. See T-0313 for the UX notice the client shows after a rescue.

## Content model

| Entity | Table | Notes |
| --- | --- | --- |
| Item | `items` | `tier` (F N M C P S), `kind` → `kinds.code`, status (`draft` / `review` / `live`), `tags[]`, `isCanary` |
| Kind | `kinds` | Admin-managed. Was a Postgres enum; see migration `0009`. |
| Recipe | `recipes` | An item can have multiple recipes; recipe-scoped links hang off these. |
| Link | `links` | Types: `f` made-from, `w` made-with, `n` needs, `s` comes-from, `e` evolved-from. Confidence: `established` / `strong` / `debated` / `hypothesis`. Exactly one of `recipeId` / `itemId` is set. |
| Combine theme | `combine_themes` + `item_combine_themes` | Admin-managed sets of playable items. |
| Discovery | `combine_discoveries` | Lifetime collection scoped `endless` or `daily`. |

Link types in the current data (counts correct at seed, drift as admins edit):

| Type | Meaning (up / down) |
| --- | --- |
| `f` | Made from / Goes into |
| `w` | Made with / Used to make |
| `n` | Depends on / Makes possible (was Needs / Needed by, T-0669) |
| `s` | Comes from / Source of |
| `e` | Evolved from / Evolved into |

Recipe-scoped: `f`, `w`, `e` (and `n` optionally). Item-level: `n`, `s`. The UI enforces this split; the schema doesn't.

## Target stack

One Next.js service (App Router, TypeScript), built as a standalone server from a Dockerfile and deployed on Railway. Beside it in the same Railway project: Railway Postgres and a private Railway Storage Bucket. Cloudflare sits in front for caching, bot protection and an origin lock. In the app: Drizzle ORM, Better Auth (users and sessions in Postgres), an in-memory rate limiter and an in-process job scheduler. External APIs: Stripe, PostHog, Resend and Buffer. Remotion videos render outside the web service. There is no Supabase, Upstash or Vercel. Details are in `docs/29_10_2026-IMPLEMENTATION.md`.

- **No volume on the web service.** All state lives in Postgres or the bucket, so deploys have no downtime and replicas stay possible.
- **Single instance for now.** The graph snapshot and rate-limit counters live in memory. If you add replicas, move the counters to Postgres and reload snapshots through `LISTEN/NOTIFY`.
- **Scheduled jobs take a Postgres advisory lock** before running, so a job never runs twice.
- **Trust only the edge in front (`EDGE`, `src/lib/edge.ts`).** `cloudflare` (default): reject requests missing the origin-lock header and read the client IP from `CF-Connecting-IP`. `railway` (Cloudflare proxy off): no origin lock, client IP from `X-Real-IP`, and never add a Railway service domain. Read the client IP only through `clientIpHeader()`. See `docs/runbooks/11_12_2026-CLOUDFLARE-PROXY-OFF.md`.
- **`NEXT_PUBLIC_*` used in client components must be declared as `ARG` + `ENV` in the Dockerfile build stage.** Next.js inlines these at build time; Railway service vars alone only reach runtime. Server Components read `process.env` at runtime, so they're fine without the ARG.

## Design

The design system's `:root` CSS variables (light and dark themes) live in `src/app/globals.css`. Fonts are Chivo and Chivo Mono. Pictograms are 32×32 SVG paths in `src/pictograms`, drawn on tier-coloured tiles with ink borders.

## Commands

Node 22, npm. All run from the repo root.

A `justfile` wraps these plus docker compose, the pm UI and dev login. Run `just` to list recipes (`just setup`, `just dev`, `just check`, `just ci`, `just db-reset`, `just psql`, `just login <email>`, `just pm`). Install with the official installer:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://just.systems/install.sh | bash -s -- --to ~/.local/bin
```

On Ubuntu 24.04+ or macOS, `sudo apt install just` / `brew install just` also work (22.04 has no apt package). Database recipes default `DATABASE_URL` to the compose Postgres on `localhost:5433`.

- `npm install` — install deps
- `npm run dev` — Next.js dev server on http://localhost:3000
- `npm run build` — production build (standalone)
- `npm run start` — run the production build
- `npm run typecheck` — `tsc --noEmit`
- `npm run lint` — Next's ESLint config
- `npm test` — vitest run (parser + graph + validator tests, no DB needed)
- `npm run test:coverage` (`just coverage`) — unit tests with the v8 coverage gate: per-area floors (core run, share, graph, auth) in `vitest.config.ts`, HTML report in `coverage/`. CI runs this instead of `npm test`. Raise a floor in the commit that lifts an area; never lower one to go green
- `just ci-full` — `ci` plus contract and e2e against the running compose stack (`just up`); the build runs in a throwaway container so it can't clobber the dev server's `.next`. GitHub runs the same suites in `.github/workflows/live.yml` (fresh Postgres, `next dev` plus the `apps/server` bundle with a shared per-run `CODE_SEED`, a random per-run `DEV_LOGIN_KEY`, no repo secrets; `scripts/ci/prepare-daily.ts` sets up today's Combine daily), running the contract suite against both :3000 and :4000. The workflow sets `INVITES_REQUIRED=1` like `.env.local`, so the invite-gate test runs
- `just contract` — API contract tests (`src/contract/`) over HTTP against the running app, inside the app container
- `just e2e` — Playwright end-to-end tests in `e2e/` against the running app (own package; see `e2e/README.md`)
- `packages/*` — npm workspaces shared by the server and the apps (T-0538). `packages/contract` (`@made-of/contract`) holds the API's zod schemas; import from `@made-of/contract` or `@made-of/contract/<area>`. `packages/core` (`@made-of/core`, import by subpath such as `@made-of/core/combine/share`) holds the pure modules both sides need, Combine's engine included (`packages/core/src/combine/engine`, T-0645: the app predicts moves with the server's own reducer, T-0647; `src/combine/<module>.ts` re-export it). Packages ship TypeScript source (Next `transpilePackages`), never import `@/…` or server code, and are type-checked, linted and tested with the root; ESLint fences `packages/core` off from `next/*`, `react-dom`, `@/…`, `node:*` and DOM or Node globals
- `apps/server` — the Hono API server the routes are moving to (Phase 2c, T-0540). `just server` runs it in compose on :4000; Next proxies its route groups to it when `SERVER_ORIGIN` is set (`apps/server/src/proxied.ts`), and it forwards everything else back to Next. `just contract-server` runs the contract suite against it. While both hold a graph snapshot they must share `CODE_SEED`; snapshot reloads go both ways through Postgres NOTIFY (`src/graph/live-sync.ts`; Next follows from `src/instrumentation-node.ts` when `SERVER_ORIGIN` is set)
- `apps/app` — the Expo app (iOS and Android only, D18; its web build is a test harness, not a product; T-0523), its own npm package for now: `cd apps/app && npx expo start` with the Next app running. See `apps/app/README.md`
- `apps/kb-mcp` — the knowledge-base MCP server for Claude Code (stdio, registered in `.mcp.json` as `made-of-kb`; T-0682). An HTTP client of `/api/admin/*`, never the database; it only reads, audits and files proposals, which an admin approves at `/admin/kb`; its own package installed on the host with `just kb-mcp`. Rules and phases: `docs/12_12_2026-KB-MCP-PLAYBOOK.md`; what goes in the KB and how (items, recipes, sources, filing): `docs/runbooks/14_12_2026-KB-CONTENT-RULES.md`
- `just screens` — on-demand screen captures (9 views × 375/768/1280 × light/dark) into gitignored `e2e/screens/out/`, for composition checks against the native build; nothing committed or compared
- `npm run db:generate` — regenerate Drizzle migrations from `src/db/schema.ts`
- `npm run db:migrate` — apply migrations to `DATABASE_URL`
- `npm run db:seed` — load `src/data/*.data.ts` into the DB (idempotent on a fresh DB; destructive otherwise)
- `npm run db:studio` — open Drizzle Studio

Service and account setup (Railway, Cloudflare, Stripe, PostHog, etc.) lives in `docs/runbooks/29_10_2026-SERVICES.md`.

## Dev login for agents

Parallel agents (Playwright, Claude) mint their own Better Auth sessions via **`POST /api/dev/login`** instead of sharing a storage-state file. The browser "Dev sign in" button (`/api/dev/sign-in`) is unchanged and keyless.

- Body: `{ "email": "<seeded user>" }`. Returns `set-cookie` headers for the session.
- Four fail-closed gates — any failure returns 404 to hide the route:
  1. `NODE_ENV !== "production"`
  2. `DEV_LOGIN_KEY` env var set (inert-by-default if accidentally deployed)
  3. `x-origin-lock` header absent (prod CF requests always carry it)
  4. `Authorization: Bearer <DEV_LOGIN_KEY>` — compared via `timingSafeEqual`
- Admin emails (see `isDevAdminEmail`) are auto-promoted to `role=admin` on sign-in.
- Full source: `src/app/api/dev/login/route.ts`.
