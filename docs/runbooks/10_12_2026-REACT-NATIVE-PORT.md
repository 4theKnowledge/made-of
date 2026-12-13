# Runbook: Made Of as one universal Expo app

Status: in progress (updated 11 Dec 2026). The App Review login is built (T-0609). Phase 4b: steps 1–5 are done (gate audit, step-up and short admin sessions, audit log, screens, review note); Face ID needs the 1.0.1 build, and the exit check is on a phone. Phase 1 is [DONE]: steps 1a–1e, and its exit criteria (the `CI` and `Live app` workflows green on main, 10 Dec 2026, T-0522). Phase 2 is [DONE] (11 Dec 2026): 2a (T-0538), 2b (T-0539), 2c (T-0540 skeleton and items; T-0548 path, evidence, Link and the server in CI; T-0553 admin and cron; T-0560 account collections and run history); every route has moved (T-0566 Combine, T-0567 account and auth; the OG images stay in Next, C45), and the typed `apiClient`, the server image with its own predeploy, and the 2d checklist (`docs/runbooks/11_12_2026-SERVER-DEPLOY.md`) are done (T-0568), so 2c is [DONE]; 2d is done: `made-of-server` serves every moved route in production behind the web's proxy (`SERVER_ORIGIN`, 11 Dec 2026; the hourly reminder cron ran on it). Phase 2 is [DONE]: its exit criteria are met (one server service, Next as the UI in front of it, CI green on the pushed commits, 11 Dec 2026). Phases 4–6 are being built ahead of the phase order against today's API, toward parity with the web (your call, 10 Dec 2026; progress under each phase, decisions and fixes in section 16): the non-game screens are at parity (T-0559), Link's screen is built (T-0555), Combine is at feature parity with motion nearly done (T-0557), and game controls sit in the native header (D20, T-0561). No phase after 1 is [DONE] yet: their exit criteria need Phase 3's sign-in and endpoints, EAS builds and native test flows. Sections and steps are marked [DONE] as they're finished. Planning tasks T-0491 (first draft), T-0492 (universal app plus hardening), T-0493 (payments, push, pricing) and T-0494 (sign-in). Written 10 Dec 2026 from a read of the codebase at `fc745f3`, plus research on Expo and app hardening (sources at the end).

> **Amended by D18 (10 Dec 2026):** the app targets **iOS and Android only**; the games aren't built for the web. The website keeps its current games until the app is in the stores, then points players to the app; Explore, item pages, share pages, sign-in and admin stay on the web. Where this runbook says "universal", "web" or "mouse" for the app, D18 wins.

This runbook moves the **whole** Made Of experience (games, Explore, item pages, share pages, account and eventually admin) onto one Expo (React Native) codebase. That one app runs on iOS, Android and the web, and works with touch, mouse, keyboard and screen readers. Next.js is retired at the end. Phase 1 makes the current app well enough tested that we can tell when the move breaks something; no app code is written until it's done.

---

## 0. The plan in one paragraph

Build **one Expo Router app** (`apps/app`) for iOS, Android and web. Web uses Expo's server output: as of SDK 58, server rendering, data loaders and middleware are stable, so item pages and share pages still get real HTML for search engines and link previews. Split the backend out of Next.js into a **long-running Node service** (`apps/server`, Hono). It owns the graph snapshot, the job scheduler, the API, emails and OG images. Next's route handlers are already `Request → Response` functions, so they move across nearly unchanged. Pure game logic (the Combine engine, missions, share cards, day keys, Link rules) lives in `packages/core` and is shared by the app and the server, which still replays every run. **Build in stages, games last:** first the app shell with Explore, item pages, account and sign-in, which proves the whole pipeline on simple screens; then Link; then **Combine, rebuilt** native-first with better mobile affordances rather than a port of the DOM board. Its game controller is pulled out alongside the simple screens, so Combine isn't a cliff at the end. Screens keep today's composition, not its pixels. Internal builds go to testers from the first stage; the public store release waits until Combine is in. Move the web over path by path behind Cloudflare as each stage lands, so Next keeps serving whatever hasn't moved yet. Harden the app and the API against cloning and tampering (section 11). The main defence remains what Made Of already does: the server decides what counts.

---

## 1. What we have today (the investigation)

| Area | Size | Fate |
| --- | --- | --- |
| `src/combine/` (engine, missions, dealer, share, daily window, rng) | ~26k lines, 29 test files | Pure parts move to `packages/core`. The `*-db.ts`, `run-store.ts`, `*-writer.ts` and `server-engine.ts` files move to `apps/server`. The `use*.ts` hooks are rewritten against platform adapters. |
| `src/graph/` (snapshot, link, explore, craft) | ~2.5k lines | Snapshot and queries go to the server. Pure Link and Explore rules go to core. |
| `src/components/combine/` | **12.4k lines**; `CombineBoard.tsx` alone is 4k | **Rebuilt** native-first, keeping today's composition. The game logic is pulled into a pure controller in core (section 8). |
| Other components (link, bowtie, craft, home, common) | ~7k lines | Rebuilt as React Native components with the same composition. Craft isn't rebuilt (D13). |
| `src/app/` pages | 23 public pages, 21 admin pages | Public pages become Expo Router routes. Phone-friendly admin screens follow mobile sign-in (Phase 4b, D16); the dense editors move in Phase 7 (section 9). |
| `src/app/api/` | 101 route handlers | Move to `apps/server` with little change. |
| `src/app/globals.css` | 4k lines, light and dark tokens | Tokens become a TS theme. The rules are rewritten as component styles. |
| `src/pictograms/` | 32×32 SVG paths | `react-native-svg` (`SvgXml`) everywhere. The sanitiser is shared. |
| `src/combine/audio/` | Live Web Audio synth (piano, chimes, pad, reverb) | Web keeps Web Audio. Native gets `react-native-audio-api` (a Web Audio implementation for RN), or pre-rendered samples. Spike it early. |
| Auth (`src/lib/auth.ts`, `src/lib/anon-session.ts`) | Better Auth with magic links and cookie sessions, plus a signed `madeof_anon` cookie id for guest Combine runs that merges into the account on sign-in (T-0175) | Better Auth on Hono. **Every player gets a silent account on first launch**, upgraded by Apple, Google, passkey or email code (section 5a). Magic links retire. |
| Analytics | `posthog-js` behind typed `track()` | Same `track()` signature: `posthog-js` on web, `posthog-react-native` on native. |
| OG images | `next/og` (satori) at `/combine/og`, `/i/[slug]/opengraph-image` | Satori plus `@resvg/resvg-js` on the server. Same designs, same `/admin/share` previews. |
| Payments | None yet; Patron is copy only | Greenfield (D4). |
| Notifications | Email daily reminder (hourly job, `notification_prefs` and `notification_sends` with a `channel` column) | **Push becomes the main daily channel** (section 10). Email stays as the sign-in fallback, for Patron receipts, and for web-only players who opt in. |

### How data reaches the browser today, and why it matters

The Combine, Link, home, account, leaderboard and collection pages load their data in **Server Components**; for example, `CombinePageBody.tsx` builds theme bundles, daily payloads, seasons and active runs and passes them to the board as props. There are no Server Actions. In the universal app, each of those loads becomes a JSON endpoint on `apps/server`. The app reads it through Expo Router data loaders on web (for server rendering) and through the typed client on native. This is the main backend work.

### Web-only browser features the client uses (counts are files)

`localStorage` 23, `document.*` 25, `getBoundingClientRect` 8, `visibilitychange` 6, `ResizeObserver` 4, `matchMedia` 4, `requestAnimationFrame` 5, `dangerouslySetInnerHTML` 6, `navigator.clipboard` 2, `navigator.vibrate` 1, Web Audio 1. Each gets a cross-platform equivalent: MMKV (web: localStorage), `onLayout`, `AppState`, `useColorScheme`, Reanimated, `SvgXml`, `expo-clipboard`, `expo-haptics`, Web Audio or `react-native-audio-api`.

### Test coverage today

- **58 vitest files.** Strong on the engine, missions, share cards, the graph, Link scheduling, bulk upload and notifications.
- **Zero end-to-end tests**, almost no API route tests, no component tests and no screen captures.

So we can show that the rules are right, but not that the product works. Phase 1 closes that gap.

---

## 2. Decisions

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | One universal app, or native beside the web? | **One universal Expo app** (your call, 10 Dec 2026). Next.js is retired once the web has moved over. **Amended by D18:** native only (iOS and Android). |
| D2 | Platforms | iOS 16+, Android 10+, and evergreen desktop and mobile browsers. Phone, tablet and desktop layouts. **Amended by D18:** iOS and Android phones; no web or desktop target for the app. |
| D3 | Order | **A working app without the games first** (your call, 10 Dec 2026). The shell with Explore, item pages (SEO), account, sign-in, leaderboards and share pages (Phase 4), then Link (Phase 5), then Combine (Phase 6). Phone-friendly admin lands after mobile sign-in (D16); the dense admin editors come last. Internal builds from Phase 4; the public store release waits for Combine. |
| D4 | Patron payments | **Yes, with the fewest taps on each platform** (your call, 10 Dec 2026). App Store and Play in-app purchase on native (one tap plus Face ID or fingerprint), Stripe wallet buttons on web (one tap plus Apple Pay or Google Pay), and RevenueCat as the one record of who is a Patron. Costs and flows in section 10b. **Still open: the Patron price.** |
| D5 | Sign-in | **No sign-in to start playing** (your call, 10 Dec 2026). A silent anonymous account on first launch. **Revised 11 Dec 2026 (your call): email one-time codes are the sign-in method, for good; Apple and Google sign-in are dropped; passkeys stay a later option if signing in feels slow.** Magic links retired. No other providers. Section 5a. |
| D6 | Build and release service | Expo EAS: start on Free ($0), move to Starter ($19/mo plus usage) when we need more builds or update reach. Prices in section 12. **Confirm.** |
| D7 | Backend shape | `apps/server`: Hono on Node, one long-running Railway service (it keeps the in-memory snapshot, scheduler and rate limits, as CLAUDE.md requires). The Expo web server is a second Railway service that calls it over the private network. |
| D8 | Repository | npm workspaces: `apps/server`, `apps/app`, `packages/core`, `packages/contract`, `packages/ui` (design tokens and primitives). The current Next app stays at the repo root until it's retired (amended 10 Dec 2026, T-0538; no `apps/web`). |
| D9 | Hardening spend | Free layers first: they cover what Made Of needs today (pricing in section 11). Talsec paid tiers (from €284/mo) or Jscrambler (quote only) only if abuse shows up. **Ask before adding.** |
| D10 | Privacy | Attestation, runtime checks, push tokens, server-stored play data for anonymous players, and names and emails from Apple and Google are new data. Update the privacy page before shipping them (CLAUDE.md: ask before changing privacy behaviour). |
| D11 | Daily reminders | **Push replaces email for the daily** (your call, 10 Dec 2026). Section 10a. |
| D12 | Matching today's design | **Composition, not pixels** (your call, 10 Dec 2026). Each screen keeps today's content, grouping and order. Better native affordances are welcome; pixel alignment is not a goal. **Tightened for Combine, 10 Dec 2026 (your call):** Combine in the app should be as close to identical to the web version as possible: same copy, look, motion, feedback, sounds and flow, screen by screen; deviate only where a phone needs it (touch, safe areas, tab bar, D19). Some UI/UX liberties are fine, such as more modern native surfaces (sheets, materials, system controls), as long as the general UI/UX holds. Other screens stay at composition parity (same content, grouping, order and copy). |
| D13 | Craft (From scratch) | **Dropped** (your call, 10 Dec 2026; T-0514). It's already off the nav and home page. It isn't ported to the native app; `/craft` stays on the web untouched until Phase 7, then is removed with its routes (`/api/craft/*`) and `src/graph/craft.ts`. |
| D14 | Where Combine's engine runs | **Superseded for the app by C93, then C94 (T-0647): the app predicts moves from the board's recipes; the server deals and keeps the record.** Was: **On the server; the app is a thin view** (your call, 10 Dec 2026: no offline play, more secure, less code, "as long as affordances make it feel performant"; spike T-0528). Each move is one request: the server applies it with the existing reducer, saves the run, and returns events plus a small diff and affordances (drop-target glow, promote cells, hints). The client never gets the theme's recipes, the seed or the RNG. Measured: server work ~5–10 ms typical and ~30–70 ms slow (a move that deals a new tray), in noisy dev; a phone round trip from Perth to Singapore ~214 ms typical (T-0529). Total ~220–290 ms, about the length of the merge animation that covers it. Confirm the feel on a real device with the first board prototype in Phase 6. The web keeps its current client engine until it moves over in Phase 7. |
| D15 | The app's home | **Today's games first** (your call, 10 Dec 2026; T-0532). The native Play tab keeps the tagline "Everything is made of something." as its title (no date or "Today" heading: tried and dropped), then today's games (Link daily, Combine daily, continue a run, streaks) and a search entry to Explore. The web hero's pitch moves to first-launch onboarding: two or three swipeable cards (the hero line, then Link and Combine), skippable, shown once. The launch splash stays a static tile, no text. The web keeps its hero. A deliberate exception to D12 for the home screen only. **Amended 10 Dec 2026 (your call, T-0542):** Play shows today's date, "Made Of" and the tagline at the top, then the search field, Dailies and Games. |
| D16 | Admin in the app | **Yes, for management on the go** (your call, 10 Dec 2026; T-0535). Admin screens ship in the one universal app, shown only to admin accounts; the server stays the gate (every `/api/admin/*` route checks the role, proven by a per-route test before the first admin screen ships). Admin actions need a fresh Face ID or passkey check and short admin sessions; no admin data is cached on the device; admin changes are audit-logged. App Store: say so in the review notes (staff tools for staff accounts); if review objects, move admin to an internal build variant. Phone-friendly screens (review queue, feedback, banners, Combine daily schedule, quick item edits, share and email previews) come right after mobile sign-in (Phase 4b); the dense editors (tree, bulk edit, themes) stay for Phase 7. Replaces "admin is web-only, last". |
| D17 | Keyboard affordances | **None in the app** (your call, 10 Dec 2026). No arrow-key focus, keyboard shortcuts or Enter/Space/Esc handling on the board or elsewhere. Screen-reader support stays (tap to select, tap to combine, announced results), and text fields still use the system keyboard. |
| D18 | Where the games run | **iOS and Android only, for now** (your call, 10 Dec 2026; T-0550). The app isn't built or tuned for the web: no desktop or tablet-web layouts, no mouse, hover or cursor work. The website keeps its current games until the app is in the stores, then each game page becomes "Play in the app" with store links. The web keeps Explore and item pages (search), share pages and preview images (with a "Get the app" link), sign-in, account and admin. The Expo web build stays only as a test harness: agents check screens through it in Playwright because there's no iOS or Android simulator on the dev machine; players never see it. Real-device checks (Expo Go now, EAS cloud simulators later) carry the weight. |
| D19 | App navigation | **Tabs everywhere, plus a now-playing bar** (your call, 10 Dec 2026; T-0552). Every page sits inside a tab (each tab has its own stack; item pages are a shared route), games included: Link and Combine open in Play's stack with the tab bar visible, so players can jump to Explore mid-game. While a game is in progress a now-playing bar sits above the tab bar on every page except that game's own screen (iOS 26: the tab bar's bottom accessory; elsewhere an overlay at the measured tab bar height). Tap the bar to resume; swipe down or the chevron minimises it to a chip; tap the chip to expand. On a game screen the other game shows only as a header chip, so nothing covers the board. |
| D23 | Combine's Hold and Recipes off the board (app) | **Trial** (your call, 11 Dec 2026). The row becomes three buttons: Hold showing held/capacity (e.g. 3/5), Recipes, Helpers. Drag a tile onto Hold to hold it; tap Hold for a sheet of held tiles, tap one to pick it up and place it. Recipes opens a sheet. The three buttons match the mission buttons' height and carry text labels ("Hold 3/5", "Recipes", "Helpers"); the history row is plain tiles, with no "N pull" label. The website keeps its row. No engine change. **Revised by C65–C67 (T-0596):** the hold is a tray under the board again and the button is History. |
| D24 | Combine's level and lives in the header (app) | **Trial** (your call, 11 Dec 2026). The header subtitle reads "1,240 · Lv 3 · ♥♥♥"; best leaves the header for a ⋮ More "Your scores" sheet (best per mode and theme, recent runs, from the existing run-history data) and the result sheet. The mission row loses level and lives, so the mission text gets the full width. |
| D20 | Game controls in the native header | **Settled** (your call, 11 Dec 2026; tried as a trial the same day and kept). On game screens the stack header carries the game's controls: back on the left; the mode as a native drop-down in the centre (Combine: Endless / Daily / themes; Link: Daily / Free play); on the right a compact game-switch chip (glyph only) when the other game is in progress, then Combine's ⋮ More or Link's ? help as native menus. Combine's score sits under the mode in the header title, smaller: the score in bold mono then "· best X" (daily: turns and found), with a pulse on change (your call, 11 Dec 2026, replacing the first try at the start of the missions row). The freed row goes to the board (edge to edge). Amends D12's near-identical bar for this one row. |
| D21 | No web-style dialogs in the app | **Native surfaces only** (your call, 11 Dec 2026: "dialog is kind of a web experience"). Anything the web shows as a centred dialog or popover becomes a bottom sheet (choices, pickers, details, menus' longer content), a native alert (confirmations) or a native menu. In-board feedback the web draws on the board (toasts, floats, the first-find card) stays on the board. |
| D22 | The Explore tab | **The Explore tab is the Directory** (your call, 11 Dec 2026). Its root is every live item A to Z under one search field and the web's Explore blurb; exploring itself happens by moving between item pages. No separate Explore landing or Directory route. |

---

## 3. Phase 1: harden the tests first (before anything else) [DONE]

Goal: a suite that pins down behaviour so every later phase is checked against it. **Write it so it runs against both the current Next app and the new Expo web app**: select on `data-testid`, which React Native's `testID` renders as on web. The same Playwright suite then proves web parity during the move. Each item is its own pm task.

### 1a. End-to-end golden paths (Playwright, checked in) [DONE]

- Add `@playwright/test` and `e2e/`, run against the compose stack with a seeded DB, and sign in through `POST /api/dev/login`. Add `just e2e` to `just ci`. Make the base URL configurable, so the same suite targets Next or Expo web.
- Flows:
  1. Guest Combine endless: deal, combine, a mission completes, level up, game over, share text.
  2. Signed-in endless: the run registers, checkpoints, finishes, appears on the leaderboard, and discoveries persist on reload (T-0462).
  3. Combine daily: core list, then bonus, then banked. A reload resumes. The local-midnight day key is right in two time zones (fake the clock).
  4. Combine fast mode.
  5. Link daily (move, hint, finish, share, leaderboard) and Link free play.
  6. Explore and item pages: open an item, follow a link, view evidence.
  7. Account: handle change, notification settings, delete account.
  8. Sign-in through a magic link (read the token from dev logs).
  9. Share pages: `/combine/s?…` and `/link/s?…` render with the right OG tags, and the images return 200.
  10. SEO: item pages return server-rendered HTML with title, description, canonical and JSON-LD; `robots.txt`, `sitemap.xml` and `llms.txt` match the current rules.
- Keyboard-only and screen-reader smoke checks with `@axe-core/playwright` on the main screens.

### 1b. API contract tests [DONE]

- Write zod request and response schemas for every player-facing route. They live in `src/contract/` for now and move to `packages/contract` in Phase 2, where they become the app's typed client. Tests check responses against them.
- Routes start parsing their input with the schemas when they move to `apps/server` in Phase 2, not in Phase 1. That changes error behaviour in ~45 handlers, so each is touched once, during the move.
- Integration tests over HTTP against the running app (`just contract`, `src/contract/__tests__/*.contract.test.ts`), so Phase 2 can point the same suite at the new server unchanged: happy path, sign-in required, bad input, rate limit, and canary and draft content never appearing.
- Cover the hard rules explicitly: no whole graph, no Link daily path, `live` content only, entitlements checked on the server.
- A unit test (`src/contract/routes.test.ts`, in `npm test` and CI) fails when a route under `src/app/api` has no contract entry and isn't admin, dev, internal or Better Auth's own.
- Known gaps a test documents as an expected failure (`it.fails`) carry their task id, so the test fails loudly once the gap is fixed.

### 1c. Recorded-run fixtures for the engine [DONE]

- Record about 20 real action logs (guest, signed-in, daily, fast, missions, helpers, game over) with their expected final state hash and score at the current `ENGINE_VERSION`. A test replays them through `packages/core`. The native build runs the same test with Jest, so every client is checked against the same engine. Regenerate the fixtures in the same commit as an `ENGINE_VERSION` bump.

### 1d. Screen captures [DONE]

Built (T-0500):

- **Screenshots are not committed.** The current app stays runnable until the switch, and stays in git afterwards (check out a tag to see any old screen), so screens are checked on demand.
- `just screens` (`e2e/playwright.screens.config.ts`, `e2e/screens/screens.spec.ts`) captures nine views: home, an item page (`/i/bread`), the Link board and result (free play, bread to sand), the Combine board mid-run, its journey sheet, collection book and game over, and account. Each is taken at 375, 768 and 1280 px, in light and dark, into the gitignored folder `e2e/screens/out/`.
- Runs repeat. Combine starts from a fixed seed through a dev-only `x-dev-seed` header on `runs/start`, honoured only behind the `/api/dev/login` gates (`src/lib/dev-gate.ts`). Link uses free play with a fixed pair. `Math.random`, timezone and locale are fixed. Masked: the home hero animation, today's Link line, and the account's address and join date.
- Point `E2E_BASE_URL` at the Expo web build to capture the same views there, for a side-by-side composition check (D12).

### 1e. Coverage gate [DONE]

Built (T-0501):

- `npm run test:coverage` (`just coverage`) runs the unit suite with v8 coverage, and CI runs it in place of `npm test`. Per-area floors in `vitest.config.ts` cover the core run (`src/combine`), share, the graph and Link rules (`src/graph`), and auth and request gating (middleware, dev gate, anon sessions, rate limits). Measured 10 Dec 2026: 92% of lines overall, from 84% (graph) to 99% (share).
- Database-bound modules (`*-db.ts`, run store, graph load) and Better Auth wiring are left to the contract suite. Client-only hooks and storage are left out, since the native app brings its own.
- Floors are raised by hand, in the commit that lifts an area, and never lowered to turn a build green.
- Weakest in scope: `graph/link-puzzle.ts` and `combine/server-engine.ts` (the rest is database code), and `middleware.ts`'s production origin-lock branch, which is worth a test.

**Exit criteria:** `just ci-full` locally, and the `CI` and `Live app` workflows in GitHub (T-0522), run unit, contract and e2e tests and pass on main. A planted scoring bug, a leaked answer path, a broken share page or a missing canonical tag each fail a test.

---

## 4. Phase 2: workspaces, shared core, server split [DONE]

Sub-steps: **2a** workspaces and `packages/contract` (T-0538); **2b** `packages/core`; **2c** the `apps/server` skeleton, then route groups moving across with the contract suite as the gate; **2d** deploying the server as its own Railway service. The app's screens (Phase 4 and 5 UI) are built alongside, against today's API.

1. Convert to npm workspaces [DONE] (T-0538). **The Next app stays at the repo root** (amends D8, T-0538): it's retired in Phase 7, and moving it to `apps/web` would rework the Dockerfile, Railway, compose, CI and docs and risk the live deploy for nothing lasting. The root `package.json` is the workspace root with `workspaces: ["packages/*"]`. `apps/app` stays its own npm package (its React and React Native versions never enter the server image or hoist against Next's) and uses the packages through `file:` dependencies and Metro `watchFolders`. Phase 1 stays green.
2. `packages/core` [DONE] (T-0539): the pure modules both sides need. It holds Combine's share text and share-card query, the day window (`utcDayKey`, open days), the client view and diff for Combine moves (generic over the state), the theme and item types clients need, the taxonomy (with its own tier, kind, link-type and confidence vocab; `src/db/core-vocab.test.ts` keeps them equal to the schema enums), link-type labels, Link and Explore shapes and the Link share card, and the pictogram sanitiser. Import by subpath, e.g. `@made-of/core/combine/share`. Left in `src`: the tutorial and its bundle (they run the reducer, so under D14 they can't move without the engine; the native tutorial needs a server-run or scripted, engine-free version, decided in Phase 6), `filters` and `daily-config` (server-only), and the Link and Explore graph rules (they walk the server snapshot; daily answers stay on the server). Combine's engine (engine, missions, deal, match, parts, levels, progression, rng, hint, serialise) stays server-side (D14); the web keeps importing it until Phase 7. ESLint fences `packages/core/**`: no `next/*`, `react-dom`, `@/…`, `node:*` or Node built-ins, and no `window`, `document`, `navigator`, storage, `Buffer` or `process` globals. Platform needs (storage, clock, fetch, audio, haptics) go behind interfaces when one first appears.
3. `packages/contract`: zod schemas plus a typed `apiClient(baseUrl, auth)` [DONE] (T-0568): `packages/contract/src/client.ts`, opt-in response validation, proven against both servers by `api-client.contract.test.ts`. The app's `api.ts` adopts it once its screens settle.
4. `apps/server` (Hono on Node) [DONE] (2c T-0540 to T-0568; 2d live 11 Dec 2026). **Started (2c, T-0540):** the skeleton runs in compose on :4000 (`just server`) and serves the read-only items group (search, items, everything, view, pictograms, health). Next proxies those paths to it with `beforeFiles` rewrites when `SERVER_ORIGIN` is set (`apps/server/src/proxied.ts`); unset, Next's own handlers serve them, which is production today. The server forwards every other path to `NEXT_ORIGIN`, so `just contract-server` runs the whole suite against it. The gates (origin lock, CSRF, stealth) live once in `src/lib/request-rules.ts` for both. Both processes hold a snapshot for now: they share `CODE_SEED`, and admin reloads reach the server by Postgres NOTIFY (`src/graph/live-sync.ts`). The server imports `src/` through `@/*` paths and bundles to one file with esbuild (`apps/server/build.mjs`) for 2d. **Second slice (T-0548):** path, evidence and Link moved. Their handlers are framework-free in `src/api/{path-evidence,link}.ts` (Request in, Response out), called by both the Next route files (the fallback) and `apps/server/src/routes/`. Sessions come from the request's headers (`src/lib/request-session.ts`), so the server needs `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL`. CI's `live.yml` builds and boots the server bundle and runs the contract suite against :3000 (proxying) and :4000. **Third slice (T-0553):** the admin API (`/api/admin/*`, 49 routes) and the cron endpoints (`/api/internal/*`) moved. Handlers live in `src/api/{admin,internal}/<path>.ts` and the Next route files re-export them; apps/server mounts them from route tables (`routes/{admin,internal}.ts`). The admin gate reads the session from request headers (`src/lib/admin-guard.ts`), and `apps/server/src/admin.test.ts` proves 401 and 403 on every admin route and method. Snapshot sync is two-way: a process announces if and only if it follows; the server always follows, Next follows from `src/instrumentation.ts` when `SERVER_ORIGIN` is set. **Fourth slice (T-0566, T-0567, T-0568):** every remaining route moved: the 18 Combine routes (`src/api/combine/**`, request-based session and guest-cookie helpers in `src/api/combine/request.ts`), the rest of account, Better Auth's catch-all, sign-in, dev login and the small routes (`src/api/{account,auth,sign-in,dev,me,banners,feedback,notifications,version}`), with `mountWith405` so wrong methods answer 405 as Next does. Craft is dropped, not moved (T-0514); the OG images stay in Next (C45). There's no in-process scheduler: two Railway cron services call `/api/internal/*`, which the server already serves. The server has its own image (`apps/server/Dockerfile`) and predeploy chain (`apps/server/predeploy.sh`, migrations under an advisory lock), and the deploy steps are in `docs/runbooks/11_12_2026-SERVER-DEPLOY.md`. With `SERVER_ORIGIN` set locally the contract suite passes through the proxy and against the server directly (164/164 each). For 2d the server needs `CRON_SECRET`, the `RESEND_*` variables, `DAILY_REMINDER_EMAIL_ENABLED` and the PostHog server key, and Next needs `SERVER_ORIGIN` at runtime as well as build time.
   - Move the 101 route handlers, the snapshot, the scheduler and cron jobs, email, Better Auth, the middleware rules (origin lock, `CF-Connecting-IP`, stealth mode) and the OG image routes.
   - The Next app proxies `/api/*` to it during the move.
   - Move the predeploy scripts with it.
   - The Phase 1 contract and e2e suites must pass unchanged against the new server.

Exit: one server service, the Next app as a thin UI that calls it, and every test green.

## 5. Phase 3: data endpoints, mobile auth, version gate

**In progress (11 Dec 2026).** Done: data endpoints, version gate, id scheme (T-0578); anonymous accounts behind a flag, email codes everywhere with magic links retired, native sessions and the app's sign-in sheet (T-0577). Left: `.well-known` files (passkeys, if they come, and app links), the Cloudflare rule for app traffic, the anonymous-account clean-up job, the stealth-mode fix, and turning the flag on. **Started 11 Dec 2026 (your call):** sign-in core (T-0577: anonymous accounts behind `ANON_ACCOUNTS_ENABLED`, email codes, Expo sessions, the app's sign-in sheet) and data endpoints, version gate, one id scheme and the app's typed client (T-0578). Apple, Google and passkeys wait for your Apple Developer and Google OAuth setup.

- Turn each Server Component load into an endpoint, shared by any remaining Next pages and the app's data loaders: [DONE] (T-0578: `/api/home`, `/api/leaderboard`, `/api/link/daily`, `/api/link/daily/rank`, the thin active-runs summary; the others already existed; `/api/combine/bootstrap` isn't needed, since the thin start, move and item routes plus `/api/home` cover it)
  - `GET /api/combine/bootstrap?theme=&mode=`
  - `GET /api/link/daily?days=` (never the path)
  - `GET /api/home`
  - `GET /api/items/:slug/page` (the item page: one neighbourhood, per the hard rule)
  - `GET /api/account/combine`
  - `GET /api/leaderboard`
  - `GET /api/account/collections`
- **Sign-in.** Email codes and native sessions [DONE] (T-0577). Apple and Google dropped (D5, 11 Dec 2026); passkeys are a later option. Build section 5a: anonymous accounts, Apple, Google, passkeys and email codes, with `@better-auth/expo` for native sessions. Serve `/.well-known/apple-app-site-association` and `assetlinks.json`, so links open the app when it's installed and the web otherwise. They're also needed for passkeys.
- **One guest identity for every game.** The anonymous accounts in 5a replace the Combine-only guest cookie (`madeof_anon`, signed with `COMBINE_SIGNING_SECRET`): every player gets an account on first play, for every game, and signing in upgrades it. Existing guest Combine runs merge into it as they do on sign-in today; the cookie and its secret retire with it (your question, 11 Dec 2026).
- **Version gate.** [DONE] (T-0578: `/api/version` sends `engineVersion` and `minAppVersion`; the app checks at launch and on resume, blocks builds below the minimum, and pulls an EAS Update when the engines differ, once EAS Update is live.) Native builds lag behind deploys, and replay rejects a mismatched `ENGINE_VERSION`. `/api/version` returns `{ engineVersion, minAppVersion }`. The app checks it at launch and on resume, then pulls an EAS Update (engine changes are JS-only, so they ship over the air in minutes) or asks the player to update. Policy for the ways-of-working doc: **an engine bump ships an EAS Update in the same release.** The run start response should also carry the run's `engineVersion` (today only the database row has it, so a client can't tell which engine a resumed run expects).
- **One id scheme in the contract.** [DONE] (T-0578: items by 8-character code, runs by UUID, run-local handles opaque; enforced in `src/contract/routes.test.ts`; written up in `packages/contract/src/common.ts`.) Link, items, search and path use the opaque 8-character codes; Combine (collection, reactions, theme completion) ships raw database UUIDs (Craft does too, but it's dropped, D13). Pick one for the native app's contract before Phase 3 freezes it, and move the stragglers.
- **Cloudflare.** App traffic goes through Cloudflare too. Make sure bot protection doesn't challenge app API calls (a scoped WAF rule, then attestation tokens; section 11).

### 5a. Sign-in and accounts: play first, sign in only when it helps

Players shouldn't have to sign in to play. Email shouldn't be needed for sign-in either, but it stays as a fallback.

**1. A silent account on first launch.** [DONE in code, off in production] (T-0577: behind `ANON_ACCOUNTS_ENABLED`, on in dev and CI. The 12-month clean-up job is built (T-0589, dry run until `ANON_CLEANUP_ENABLED=1`). Still to do: attestation, and the web's switch from `madeof_anon`. Turning it on in production waits on the stealth-mode fix below.)

- Use Better Auth's `anonymous` plugin to create a real user row (flagged anonymous) the first time the app or site opens, with no screen at all.
- From the first tile, everything saves on the server: runs, discoveries (today guests keep them only on the device, T-0462), daily results, notification prefs and the push token.
- It replaces the hand-rolled `madeof_anon` cookie id (T-0175). The existing merge hook becomes Better Auth's `onLinkAccount`, which moves runs, discoveries and progress onto the full account when the player upgrades.
- Native keeps the session in secure storage (`@better-auth/expo`); web keeps the cookie.
- Clean up: anonymous accounts with no activity for 12 months (and no purchase) are deleted by a scheduled job (advisory lock, dry-run mode, admin trigger, per the ways-of-working doc). [DONE in code, dry run until switched on] (T-0589: `src/lib/anon-cleanup.ts`, rule in `src/lib/anon-cleanup-rules.ts`, deletes through `deleteAccount()`. Cron route `POST /api/internal/accounts/anon-cleanup` (`x-cron-secret`), admin trigger `POST /api/admin/accounts/anon-cleanup` and buttons on `/admin/debug`. Deletes only with `ANON_CLEANUP_ENABLED=1`. Production still needs a daily Railway cron service calling the internal route, set up like the two in `docs/runbooks/09_12_2026-CRON_PRIVATE_NETWORK.md`.)
- Abuse: creating anonymous accounts is rate-limited per IP, and on native tied to attestation (section 11).

**2. Ask to sign in only when it's worth it to the player:**

- to play on a second device ("Keep your collection on all your devices");
- after a Patron purchase ("Save your Patron perks");
- to appear on leaderboards under a chosen handle;
- after a few days' streak.

Each prompt is one screen with one-tap options:

| Option | Where | Notes |
| --- | --- | --- |
| **Sign in with Apple** | iOS (native sheet, `expo-apple-authentication`) and web (Apple JS) | Apple requires it in the app once Google is offered. Uses Better Auth's `apple` provider with the ID-token flow. |
| **Sign in with Google** | Android (Credential Manager account picker) and web (Google One Tap); also offered on iOS | Better Auth's `google` provider with the ID-token flow. |
| **Passkey** | Every platform (Face ID, fingerprint, Windows Hello) | Better Auth's `passkey` plugin. Needs the `.well-known` files above. Offer "add a passkey" after the first sign-in, too. |
| **Email code** | Every platform; the fallback | Better Auth's `emailOTP` plugin, a 6-digit code (fills automatically from Mail on iOS). Covers shared computers, Android phones without Google, and people who'd rather not use Apple or Google. It's also the recovery path. |

- **Magic links retire now** (your call, 11 Dec 2026; was "once the app serves the web"). The web and the app sign in with email codes; the magic-link plugin accepts links already sent for one week, then goes. Codes do the same job better on phones, where links open in the wrong browser.
- **No other providers.** Facebook's tracking baggage conflicts with our analytics rules, and X, Discord and GitHub don't fit this audience. Each extra button slows the choice for little gain.
- **Cost:** none. Apple, Google, passkey and email-code sign-in are all free, and emails go through Resend as now.

**Details to get right:**

- **Account linking.** Turn on Better Auth's account linking with Apple and Google as trusted providers, so the same verified email across providers becomes one account, not two. An anonymous account upgrading to an email that already has an account merges into the existing one; show the player what's being combined before it happens.
- **Apple's private relay.** Players can hide their email behind an `@privaterelay.appleid.com` address. Register our sending domain (Resend) with Apple's private email relay service, or mail to those players is dropped. That matters for Patron receipts and the email-code fallback.
- **Leaderboards.** Anonymous players play and see their rank privately. Appearing on public boards needs an upgraded account. That also cuts down on throwaway cheating accounts.
- **Delete account.** It stays in the app (Apple requires it). For Sign in with Apple accounts, also revoke the Apple token through Apple's REST API. Anonymous accounts can be deleted too ("Reset everything").
- **Analytics.** Still identified by the Better Auth user id only. An anonymous account keeps its id when it upgrades, so funnels stay joined, and we never send email or name.
- **No child data.** Unchanged: no child profiles. Apple and Google sign-in don't change that.
- **Admin.** The magic-link and email-code emails keep previews in `/admin/email`. `/admin` user lists show the account type (anonymous or upgraded) and the linked providers.

**Can start before the port.** The anonymous-account half also fixes guest progress on today's web app. It's filed as its own task so it can ship on Next first, then carry straight into the universal app.

## 6. Phase 4: the app shell and the simple screens (iOS, Android, web)

**Progress (11 Dec 2026):** built in `apps/app` against today's API: shell with tabs on every page and the now-playing bar (D19, T-0552), welcome cards, settings and haptics (T-0543), Play home (T-0542), Explore as the Directory (D22, T-0563), item pages with the web's bowtie (T-0562), Account at the web's `/account` order with collections and run history (T-0559, T-0560), leaderboard with `?game` and "You", site banners, feedback, pull to refresh everywhere (T-0558). Not started: the typed API client, `packages/ui`, PostHog, EAS builds and internal testing, Maestro flows, item-page SEO on Expo web (moot under D18), share pages.

Goal: a working app without the games. The screens here are low risk, so they prove the whole pipeline before the hard ones: the typed API client, mobile auth, theme tokens and fonts, platform adapters, EAS builds, TestFlight and Play internal testing, and Expo web server-rendering crawlable item pages.

**Shell:**

- `apps/app`: Expo SDK (latest, 58 or later) and Expo Router with `web.output: "server"`. Native layout: tabs (Play, Collection, Leaderboard, Account). Web layout: the current header and footer. Use platform files (`_layout.web.tsx`) where the two differ. Play and Collection stay stubbed in internal builds until Link (Phase 5) and Combine (Phase 6) land.
- `packages/ui`: theme tokens generated from the `:root` light and dark variables in `globals.css`, Chivo and Chivo Mono through `expo-font`, plus tile, pictogram, button, sheet, toast and banner primitives.
- Typed API client from the zod contracts (`src/contract`, by now `packages/contract`).
- Platform adapters for core: storage (MMKV on native, localStorage on web), clock, fetch with auth, haptics, clipboard, share (native share sheet; Web Share API with a copy fallback), audio.
- `track()` on PostHog for each platform, identified by the Better Auth user id only, with no session replay.
- **App icon and splash** (T-0524): the web's big-bang starburst on F-tier lavender. The first set (iOS icon, Android adaptive and monochrome, splash tile, web favicon) is in `apps/app/assets/images`; the splash holds until fonts load. Expo Go shows its own splash, so check it in the first internal build. Before release, add a layered Icon Composer icon for iOS 26.
- **Pull-to-refresh on every screen**, games included (your call, 10 Dec 2026; T-0558). The previous result stays on screen while it reloads; on a game it re-fetches the server's view and never resets the run.
- **Haptics** (T-0525), a platform adapter of named events so the feel is tuned in one place: native uses `expo-haptics`, web is a no-op. A Haptics switch in Account settings and beside Sound in the game's sound menu, saved on the device, on by default (iOS also honours the system setting). Link uses it from Phase 5 (valid move, wrong move, solved); Combine from Phase 6.
- CI: EAS Build profiles, Jest running the shared fixtures, **Maestro** native flows mirroring 1a, and the Phase 1 Playwright suite pointed at Expo web.
- **Internal builds start here.** EAS builds go to TestFlight and Play internal testing from this phase on. The public store release waits for Combine (section 10c).

**Screens:**

- **Home and onboarding** (D15): Play opens on today's games under the tagline, and first-launch welcome cards.
- Explore (the bowtie, one neighbourhood per request), leaderboards, banners, feedback.
- Sign-in (section 5a) and account, including delete account (Apple requires in-app deletion, and the API exists).
- **Item pages and SEO:** Expo Router server rendering with `<Head>` tags, the same canonical URLs (`/i/[slug]`, `/explore/[slug]`), JSON-LD, the sitemap, `robots.txt` and `llms.txt` (served by `apps/server` or Expo API routes), and the crawler rules from CLAUDE.md. Check search-engine HTML and Lighthouse against the Next pages before moving them.
- **Share pages** `/combine/s` and `/link/s`, if they fit: server-rendered with OG tags pointing at the server's image routes. `/admin/share` keeps previewing them. If they don't fit, `/link/s` moves with Link (Phase 5) and `/combine/s` with Combine (Phase 6).

Meanwhile, Combine step 1 (the controller, section 8) can run alongside this phase and the next.

### Matching today's screens: composition, not pixels

Each screen keeps today's composition and content: what's on screen, in what grouping and order (D12). Better native affordances are welcome where they help: sheets, haptics, system controls, gestures. Pixel alignment with the Next app is not a goal. Check each rebuilt screen side by side with `just screens` (1d) pointed at both apps.

### Designing for every platform and input

The app has to be good on all of these, not merely work on them:

- **Touch:** big targets (at least 44 pt), haptics on combine, level-up and mistakes, gestures with tap alternatives, bottom sheets, one-handed reach (main actions in the bottom third), safe areas.
- **Mouse and trackpad:** none (D18: phones only).
- **Keyboard:** none (D17). No board focus, shortcuts or Esc handling.
- **Screen readers:** each tile announces its name and tier, there's a tap-to-select then tap-to-combine path, and results are announced through a live region. VoiceOver, TalkBack, and NVDA on web.
- **Size:** phone portrait first; phone landscape and tablets work but get no layouts of their own (D18).
- **Settings:** honour reduced motion (Reanimated), larger text and dark mode.

### Phase 4b: admin on the phone (D16)

Starts once mobile sign-in (Phase 3) is in, alongside the rest of Phase 4.

1. **Audit first.** [DONE] (T-0583, 11 Dec 2026: 69 route-method pairs on 49 paths, all 401 signed out and 403 non-admin on both Next and apps/server; `src/contract/admin-gate.test.ts` is the registry check.) A contract test per `/api/admin/*` route (49 today) asserting a signed-out caller gets 401 and a signed-in non-admin gets 403. A route-registry check fails CI when an admin route has no such test. This proves the server is the gate before any admin screen ships.
2. **Step-up and sessions.** [DONE] (T-0603 step-up, C78–C79; T-0607 short admin sessions, C87.) Admin writes require a fresh local check (Face ID, fingerprint or a passkey) within the last few minutes, and admin sessions are short. Server-side: admin write routes reject a stale step-up. No admin responses are cached in MMKV or on disk.
3. **Audit log.** [DONE] (T-0603, C80.) Every admin write records who, what and when; a simple list in admin.
4. **Screens** [DONE] (T-0603 hub and audit, T-0604 review, feedback and banners, T-0605 daily, items and previews; 11 Dec 2026), shown only to admins (an Admin entry on the Account tab, not a tab of its own): review queue (draft and review items to live), feedback inbox, banners, Combine daily schedule, quick item edits, share and email previews. Same API as the web admin.
5. **App Store:** [DONE] (T-0608: the note's text is in section 10c.) Note in the review notes that staff tools appear only for staff accounts. Fallback if review objects: an internal build variant (separate bundle id via `app.config.ts`) that carries admin, installed alongside the store app.

## 7. Phase 5: Link

**Progress (11 Dec 2026):** the native Link screen is built (T-0542, redesigned as layout C in T-0555): daily and free play, start and result cards, hints, give up, large-set rows, pull to refresh, the web's copy. Free-play server fixes landed (T-0556). Header controls built and settled (D20, C35). Parity pass done (T-0584, C50–C54): the result card, rank row, give-up panel, mode menu and sharing match the web; the Link leaderboard matches. Left for Phase 5: the Maestro native flow, and moving the app's share code onto `@made-of/core`. Left: the rank on a saved daily (needs sign-in) and the Maestro flow.

The first game screen: smaller than Combine, and daily.

- Link board and result, daily and free play, hints, and the Link leaderboard.
- The `/link/s` share page, if it didn't land in Phase 4.
- Every move is still checked on the server; the app never holds the answer path.
- Flow 5 from 1a passes on Expo web, and its Maestro twin on native.

## 8. Phase 6: Combine, rebuilt

**Progress (11 Dec 2026):** the native Combine screen plays as a thin view over the dev-gated move API (T-0547, T-0557): reliability and resync, thin views, the web's toasts, shelf, hold and recipes, daily gate, result, detail card with reactions, collection with mastery, More, How to play, the guided tutorial (server replay, C29), sound (C30) and the web's motion timeline (C31). Header controls built and settled (D20, C33: board edge to edge, 374pt cells at 390x844 and about 211pt at 375x667, up from about 160); tip line removed (C32). Drag ✓ / ✕ badge in (C34). Left for this phase: ungating the move API (mobile auth, per-move rate limit, durable replay map), the Combine routes on apps/server, battery profiling and playtesting.

The rebuild is a chance to design for mobile properly rather than port the DOM board. It keeps today's composition (D12): the same HUD, board, tray and overlays, in the same grouping and order. The affordances change; what's on screen doesn't. The public store release waits for this phase, because Combine is what players come for.

1. **Move API first, then a thin controller** (D14). Turn the T-0528 spike (`POST /api/combine/runs/[id]/move`, dev-only today) into the real endpoint: events plus fine-grained patches (the client derives found, howMade and counts from events), affordances on each move, the theme bundle cached per snapshot, a per-move rate limit sized for play, discoveries written only for the new item, and a smaller stored state (the undo snapshot as a small diff, `lifetimeKnown` stored once). Add a known-recipes endpoint for the detail card, collection and mastery, and an item catalog without recipes. The client-side controller is then only view state: drag and selection, optimistic tile placement, animation queue, sending one move at a time with its sequence number, retry on a dropped connection. Test it against the 1c fixtures replayed through the endpoint. This step needs no UI, so it can run alongside Phases 4 and 5.
2. **Board:** Reanimated for deal, crumble, merge and level-up. Drag with `react-native-gesture-handler` Pan, hit-testing against `onLayout` geometry. On web it supports the mouse as well (no keyboard play, D17).
3. **Mobile affordances to design in:**
   - haptics (T-0525): pick-up, drop on a tile, recipe made, new discovery, each chain step (rising), mission complete and level-up, mistakes and crumbles, losing a life; called from Reanimated worklets through `runOnJS` and debounced so a fast chain doesn't buzz continuously;
   - a drop-target highlight while dragging;
   - long-press for item detail;
   - a thumb-reach helper tray;
   - bottom-sheet journey and collection;
   - pause and resume through `AppState` (a backgrounded run is saved straight away);
   - optional landscape and tablet layouts.
4. **HUD:** score, turns, lives, missions, helpers.
5. **Overlays:** game over, detail card, journey sheet, collection book, mode and theme picker, onboarding and tutorial.
6. **Audio:** the same synth design. Spike `react-native-audio-api` in the first week. If latency on mid-range Android isn't good enough, render the voices to samples played with `expo-audio`.
7. **Battery** (T-0531), designed in rather than tuned later. The engine's compute is negligible either way; what drains is:
   - **the screen and animation:** Reanimated on the UI thread, nothing drawing when nothing moves, no idle re-renders (React Compiler helps, and profile the board);
   - **audio:** live synthesis runs all the time while music plays; pre-rendered samples through `expo-audio` are much cheaper, which weighs in the item 6 spike;
   - **the radio,** if Combine moves to the server (T-0528): one keep-alive connection per run, tiny diff responses, nothing sent while idle; on mobile data the radio stays awake through active play, so keep requests to one per move;
   - **background:** pause the run, timers and audio on `AppState` background (item 3 already saves the run then).
7. **Saves:** the current storage format, over the platform adapter. Server runs use the existing endpoints.
8. **Share:** the same `share.ts` text, a link to `/combine/s?…` (the page itself lands in Phase 4 if it fits, otherwise here), and the native share sheet or Web Share API.
9. **Playtesting:** log each round in `09_12_2026-COMBINE-ENDLESS-FUN.md`, per the ways-of-working doc.

## 9. Phase 7: move the web over, then admin

> **Changed by D18.** The games don't move to an Expo web build. Once the app is in the stores, `/link` and `/combine` become "Play in the app" pages with store links (share pages keep their result card plus "Get the app"). Explore, item pages, share pages, sign-in, account and admin stay on the web; whether they stay on Next or move to Expo web is decided then. The path-by-path plan below applies only to what does move.

- **Move path by path, as each phase lands.** Run Expo web on a staging host and point the Phase 1 suite at it. Then use Cloudflare origin rules to send one path at a time to the Expo web service, with everything else still on Next: `/i/*` and `/explore/*` once Phase 4 is in, then `/link` and `/link/s` after Phase 5, then `/combine` and `/combine/s` after Phase 6. Roll back by flipping the rule. This phase finishes the move.
- **The rest of admin** (the dense tables and forms: tree, bulk edit, themes, kinds and the like) moves last. Phone-friendly screens are already in from Phase 4b (D16); these work best on tablet and desktop but ship in the same app, admin-only. To get there sooner, wrap the existing admin React components as Expo DOM components (`"use dom"`) and rewrite them piece by piece later. Expo says DOM components are no silver bullet, but performance matters little for admin. Server Functions don't work inside DOM components, so admin calls the API.
- **Remove Craft** (D13): `/craft`, `/api/craft/*`, `src/graph/craft.ts` and its contract entries go rather than move.
- When no path routes to Next, delete the Next app (the root `src/app`, `next.config.ts` and its dependencies).

## 10. Phases 8 to 10: push, payments, release

### 10a. Push notifications: the daily reminder without email

Today the daily reminder is an email: an hourly job sends between 10:00 and 12:59 in the player's time zone, one per player per day, logged in `notification_sends` (which already has a `channel` column). In the app, **push becomes the default channel for the daily**, and email becomes the fallback for players who only use the web and opt in.

**Three ways to deliver, for three kinds of player:**

| Player | How | Why |
| --- | --- | --- |
| Signed in, app installed | **Server push** through the Expo push service | The server knows if they've played on any device, so it never nags someone who played on the web this morning. |
| Not signed in, app installed | **Server push** too: everyone has an anonymous account (section 5a), so the server knows their play state. **Local notifications** (`expo-notifications`) are the backup when offline or before the first sync. | Reminders with no sign-up. Playing today cancels today's local reminder and schedules tomorrow's. |
| Web only | Email (opt-in, as today). Later, optionally **Web Push** (free, VAPID keys) on desktop browsers. | iPhone browsers only get web push for sites added to the home screen, so email stays the safe fallback. |

**Asking for permission with as few taps as possible:**

- Never ask at launch. Ask at the moment it makes sense: after the first daily is finished ("Want a nudge when tomorrow's is ready?"). That is one tap on our button, then one on the system prompt.
- On iOS, use **provisional authorisation** (`allowProvisional`): notifications go quietly to Notification Centre with no prompt at all, and iOS lets the player "Keep" or "Turn off" from the notification itself. Upgrade to full alerts when they say yes to our prompt.
- Android 13 and later needs the runtime permission, so use the same post-daily moment.
- Settings: one switch per kind in Account, the same `notification_prefs` rows the email uses, and the system settings link.

**What to send (keep it small; a reminder players resent becomes an uninstall):**

| Kind | When | Example |
| --- | --- | --- |
| `daily_ready` (replaces the email) | Once a day in the player's morning, or at the hour they usually play (learned from their run history), only if a daily is waiting | "Combine #128 and Link #46 are ready. Today's Link: Flax fibre → Molybdenite." |
| `daily_streak` | Evening, only if they have a streak and haven't played | "Keep your 6-day streak: today's daily closes at midnight." |
| `run_rescued` (optional) | After a deploy rescues an in-flight run (T-0313) | "Your run was saved and scored." |

- At most one push a day by default.
- Only public puzzle facts go in the text (start, goal, number), never answers.
- Tapping opens the right screen through a deep link (`/combine?mode=daily`, `/link`).

**Server work:**

- A `push_tokens` table: user id, Expo push token, platform, app version, created, last seen and revoked.
- Endpoints: `POST` and `DELETE /api/account/push-token`.
- The hourly reminder job picks one channel per player: push if they have a live token and push is on, otherwise email if they've opted in. Make the send log unique on `(user, kind, day)` **across channels**, so nobody gets both.
- Send in batches of 100 through the Expo push API (free; 600 notifications a second per project). Check push receipts afterwards, and revoke tokens that come back `DeviceNotRegistered`.
- Same advisory lock, same dry-run and audience switches (`DAILY_REMINDER_*`), extended with `DAILY_REMINDER_PUSH_ENABLED`.
- **Admin preview**, per the ways-of-working doc: `/admin/notifications` shows each kind's title and body as it would render on iOS and Android, with a "send a test push to my devices" button.
- Update `09_12_2026-DAILY_NOTIFICATIONS.md` and the notification-kind registry.

**Cost:** none. The Expo push service is free, and APNs and FCM underneath it are free.

### 10b. Payments: Patron with the fewest taps

Patron (monthly or yearly; perks on `/pricing`: early access, extra collections, deeper stats, a badge) is the product. **No price is set yet.** The examples below use $4.99 a month and $39.99 a year only to show the fees.

#### The flow on each platform

| Platform | What the player does | Taps |
| --- | --- | --- |
| iPhone and iPad | Tap "Become a Patron", then the App Store sheet, then Face ID | **2** |
| Android | Tap "Become a Patron", then the Play sheet, then fingerprint | **2** |
| Web | Tap the Apple Pay or Google Pay button (Stripe Express Checkout Element, on our page with no redirect), then confirm on the device | **2** |
| Web, no wallet | Stripe Link autofills a saved card, or the player types one in Stripe's embedded form | 3 or more |

Design rules:

- **No sign-in needed to pay.** The purchase attaches to the player's account, anonymous or not (section 5a), so it's safe from the first tap.
- RevenueCat's app user id is the Better Auth user id from launch, so upgrading the account never orphans a purchase. Straight after buying, prompt "Save your Patron perks" (Apple, Google or passkey in one tap), so a lost phone doesn't lose the perks. Store restores still work as a backstop.
- **Restore purchases** in Account (Apple requires it).
- Manage or cancel: native goes to the store's subscription page; web goes to the Stripe customer portal.
- **One entitlement:** RevenueCat tracks App Store, Play and Stripe purchases against the Better Auth user id. `apps/server` checks entitlements against RevenueCat's API and its webhooks, cached in a `entitlements` table. The app only hides what the server already blocks.
- Admin: `/admin/patrons` lists entitlements, and the Patron receipt email gets a preview in `/admin/email`.

#### What it costs

| Service | Price | Notes |
| --- | --- | --- |
| Apple App Store | **15%** of each sale under the Small Business Program (under $1M a year in proceeds); otherwise 30% (15% after a subscriber's first year) | Apple collects and pays sales tax and VAT for us. |
| Google Play | **15%** on auto-renewing subscriptions from day one | Google handles tax. |
| RevenueCat | **Free until $2,500 a month in tracked revenue**, then 1% of tracked revenue (measured before store fees) | Saves building receipt checks, store webhooks and cross-platform syncing ourselves. Worth it. |
| Stripe (web) | US: **2.9% + 30¢** per card payment, plus 1.5% for international cards and 1% if currency converts. Billing (subscriptions) adds about **0.7%**. Apple Pay, Google Pay and Link cost nothing extra. | Rates vary by country; check Stripe's page for ours. Stripe does **not** handle sales tax or VAT unless we add Stripe Tax or Managed Payments (merchant of record, extra fee). |
| US iOS link-out to web checkout | Apple can't currently take a commission on US purchases made through an external link (court order). Apple has asked a court to allow 5% for small businesses; undecided. | It saves about 12% per US sale, but adds steps: leave the app, pay in the browser, come back. Not the fewest-taps path. Revisit once the rate is settled. |

Worked example per sale, before tax and RevenueCat's 1%:

| | $4.99 monthly | $39.99 yearly |
| --- | --- | --- |
| App Store or Play (15%) | we keep **$4.24** | we keep **$33.99** |
| Stripe, US card (2.9% + 30¢ + 0.7%) | we keep **$4.51** | we keep **$38.25** |

Takeaways:

- The stores cost about 5 percentage points more than Stripe on the monthly plan and about 10 more on the yearly one, but they convert better on phones (two taps, saved payment, no form).
- Push yearly plans: the fixed 30¢ matters less, and yearly is easier for players.
- Once revenue passes $2,500 a month, RevenueCat takes 1% (about 5¢ on the monthly plan).

**Is paid worth it?** RevenueCat costs nothing until revenue is real, and saves weeks of fiddly receipt and webhook work per store, so yes. Stripe is pay-as-you-go with no monthly fee, so yes. A merchant of record (Stripe Managed Payments, or Paddle or Lemon Squeezy at roughly 5% + 50¢) is worth it only if handling sales tax and VAT ourselves becomes a burden. The stores already do it for native sales.

### 10c. Release

- Apple developer account (**$99 a year**) and Google Play Console (**$25 once**); confirm before buying.
- Store listings and screenshots from Maestro.
- Privacy labels, updated for attestation, push tokens and purchases (D10).
- TestFlight and Play internal testing have run with the playtesters since Phase 4. The public store release waits until Combine is in (Phase 6), then goes out as a staged rollout.
- Don't opt into the kids category ("no child data" stands).
- **App Review notes: staff tools** (Phase 4b step 5, D16, T-0608). Guideline 2.3.1 bars hidden or undocumented features, so the staff-only admin screens are disclosed. Paste this into App Store Connect → the app → the version → **App Review Information → Notes** for every App Store submission, and into **TestFlight → Test Information → Beta App Review notes** for external testing:

  > Made Of includes content-management tools for our own staff (a review queue for new items, banner and feedback management, the daily puzzle schedule and quick item edits). They appear under Account → Admin only for staff accounts, whose role is set on our server, and every staff action is checked by the server. They don't change what players can see or do, and no ordinary account can reach them, so the demo account you're given won't show them. Sign-in is by a one-time code sent by email; the review account's details are in the sign-in fields above.

  **TestFlight for now: internal testers only** (your call, 11 Dec 2026). Internal testers (App Store Connect team members, any role, up to 100) skip Beta App Review. **Before inviting external testers** (email invites or a public link), the first build of each version goes through Beta App Review, and reviewers must be able to sign in: turn on the review login below (T-0609, built), then fill the review notes and sign-in fields.

  **The review login [DONE]** (T-0609, C90). One review address signs in with a fixed 6-digit code; nothing is emailed to it. Set up per review:
  1. Pick an address for the review account (any, e.g. a `review@` alias; it never receives mail) and a random 6-digit code.
  2. Set `REVIEW_LOGIN_EMAIL` and `REVIEW_LOGIN_CODE` on **both** Railway services (web and made-of-server); both serve sign-in. Off unless both are set and the code is 6 digits.
  3. In App Store Connect, tick **Sign-in required** and enter the address as **User name** and the code as **Password**, and add to the notes: "Enter the user name on the sign-in screen, tap Send code, then enter the password as the code. No email is sent to this address."
  4. After review, unset both vars (or change the code) until the next one.

  The account is a normal player: it skips the invite gate so its first sign-in creates it, and the admin gate refuses it whatever its role (the code is shared with Apple). The code still goes through Better Auth's normal limits (hashed, 10-minute expiry, 3 tries, 5 requests per address per 15 minutes). Fallback if review still objects: the internal build variant in Phase 4b step 5.

---

## 11. Hardening against reverse engineering and tampering

### What's worth protecting, and from whom

| Asset | Threat |
| --- | --- |
| The knowledge graph and its sourced evidence (the real product) | Bulk scraping by people or AI agents, and cloned apps built on the content |
| Leaderboards and daily results | Bots and tampered clients submitting fake runs |
| The Combine design and code | Decompiled and cloned, now faster with LLM-assisted tools |
| Paid perks (later) | Entitlement bypass |

### The honest limit

Anything shipped to a device can be read. **Hermes bytecode is a speed feature, not protection.** Open-source decompilers cover every Hermes bytecode version, and the JS-to-native bridge can be hooked. Obfuscation raises the cost of copying but doesn't prevent it. The goal is to make copying and cheating expensive, detect it, and **keep the valuable decisions on the server**.

### Finding from this investigation

The Combine theme bundle sent to the browser (`serialiseBundle`) holds **every recipe in the theme**. For the Everything theme that is much of the graph's recipe layer, and it means a daily's core list can be solved on the client.

- The server still checks every run by replay, so leaderboards hold.
- But the bundle is the easiest thing to scrape, and it bends the spirit of "daily answers stay on the server".
- Options, in rising cost:
  1. Send recipes as opaque per-session ids, with names resolved only for items the player has found.
  2. Send only the recipes reachable from the current deal and expand them as the run goes (the dealer already tracks reachability).
  3. Resolve combines on the server, which adds round-trip latency to every move.
- ~~Recommend option 2 for the daily, and option 1 or 2 for endless.~~ **Superseded by D14:** option 3, combines resolved on the server. The spike (T-0528) measured the added latency and found it acceptable once the server moved to Singapore. The web's bundle stays until the web moves over (Phase 7).

### The layers, cheapest and most effective first

1. **The server decides** (have it; keep it).
   - Replay every run with the shared engine.
   - Keep daily answers server-side; one neighbourhood per response; entitlements on the server; `live` content only.
   - Apply the same rule to every new endpoint: return only what the screen needs (a checklist item in the ways-of-working doc).
2. **API abuse controls.**
   - Move rate limits from memory to Postgres, as CLAUDE.md requires before replicas exist anyway.
   - Add per-account and per-device quotas on content endpoints (`view`, `items`, `search`, `evidence`).
   - Log scraping patterns: enumeration of sequential codes, high fan-out.
   - Use **canary items** (`is_canary`) as honeytokens. They already appear only in API responses, so a canary showing up in someone else's product proves a scrape. Seed per-account or per-day variants to trace the source.
3. **Prove the request comes from our real app.**
   - **Native:** App Attest (iOS) and Play Integrity (Android) through Expo's `@expo/app-integrity`. Attest a hardware-backed key once per device, then sign sensitive requests (run finish, leaderboard submit, sign-in, purchases); `apps/server` verifies them.
     - It's **alpha** in Expo's docs, so wrap it behind our own interface.
     - The attestation services are rate-limited, so roll out in stages.
     - Start in "log only" mode, then require it for leaderboard eligibility. Never block guest play on it.
   - **Web:** Cloudflare Turnstile on sign-in and on run finish for leaderboard submits; Cloudflare bot management on the content APIs.
4. **Runtime protection on the device.**
   - freeRASP (Talsec, free tier) detects root and jailbreak, hooking frameworks (Frida), debuggers, emulators, tampering and repackaging.
   - **Report to the server; don't crash.** Flag the session so its scores are held for review. Crashing just tells attackers where to patch.
5. **Make the shipped code harder to read.**
   - With Combine's engine on the server (D14), the app holds no recipes, seed or scoring rules, so there is much less worth protecting. If obfuscation is still wanted: before Hermes compiles, a Metro transformer running `javascript-obfuscator` on the controller only (string encoding, control-flow flattening). Whole-app obfuscation hurts startup and debugging. Do the same for the web build.
   - Android: R8/ProGuard with minification and resource shrinking. iOS: strip symbols.
   - **No public source maps.** Upload them privately to the error tracker only.
   - No secrets in the bundle: `EXPO_PUBLIC_*` values are public by definition.
   - Admin screens ship in the app but only render for admin accounts (D16); the server rejects everyone else, so finding them in the binary gains nothing. Keep admin strings and endpoint names out of player-facing bundles where cheap (lazy-loaded admin routes).
   - Commercial obfuscation (Jscrambler and similar, with anti-debugging and polymorphic code aimed at LLM-assisted analysis) only if D9 says so.
6. **Network.**
   - TLS everywhere through Cloudflare.
   - Certificate pinning (e.g. `react-native-ssl-public-key-pinning`) only with **backup pins at the CA level**, because Cloudflare rotates edge certificates and a wrong pin bricks the app. It's optional; attestation covers most of the same risk.
7. **Watermarking and detection.**
   - Per-account canaries (above) and subtle per-build markers in the app.
   - Watch the app stores and the web for clones.
8. **Legal.**
   - Terms of service that forbid scraping, reverse engineering and automated play; copyright notices on content.
   - Store takedown requests for cloned apps, and DMCA notices.
   - Keep blocking AI training crawlers (already in `robots.ts`).

### What the hardening tools cost

| Tool | Layer | Price |
| --- | --- | --- |
| Server replay, quotas, canaries, Postgres rate limits | 1, 2 | Free (our own code) |
| Apple App Attest and Google Play Integrity, through `@expo/app-integrity` | 3 | Free. Play Integrity has a daily request quota we can ask Google to raise. |
| Cloudflare Turnstile | 3 | Free (up to 20 widgets on the free plan) |
| Cloudflare Bot Fight Mode / Super Bot Fight Mode | 2 | Free plan / included in Cloudflare Pro (about $20–25 a month) |
| Cloudflare Bot Management (per-request bot scores) | 2 | Enterprise only, by quote. Not needed now. |
| freeRASP (Talsec) | 4 | **Free**, under a fair-use policy, up to about 100,000 downloads, no support promise |
| Talsec RASP+ Starter / Full App Safety Suite Starter | 4, 5 | **€284 / €648 a month** (up to 10k downloads); Business plans by quote |
| `javascript-obfuscator` (Metro transformer) | 5 | Free (open source) |
| Jscrambler | 5 | **Quote only.** No public prices; third-party figures disagree. Free trial. |
| R8/ProGuard, symbol stripping, private source maps | 5 | Free |
| Certificate pinning (`react-native-ssl-public-key-pinning`) | 6 | Free (open source) |

**Recommendation:** every free layer covers what Made Of needs now, for $0 a month (or about $20–25 with Cloudflare Pro). Talsec's paid tiers and Jscrambler only earn their cost if we see tampered clients or clones that the free layers miss.

### Where each layer lands in the phases

| Phase | Hardening work |
| --- | --- |
| 3 | Rate limits in Postgres, quotas, bundle minimisation, canary seeding |
| 4 | No public source maps, obfuscation on `core`, R8 and symbol stripping, attestation in log-only mode (from the first internal builds), Turnstile on web sign-in |
| 5 to 6 | freeRASP reporting, Turnstile on run finish, attestation required for leaderboard eligibility, obfuscation on the Combine controller |
| 10 | Privacy page and store labels updated (D10), terms updated |

## 12. Running costs at a glance

| Item | Cost |
| --- | --- |
| Apple developer | $99 a year |
| Google Play Console | $25 once |
| Expo EAS | Free $0 → Starter $19/mo + usage → Production $199/mo + usage |
| Expo push service | Free |
| RevenueCat | Free under $2,500/mo tracked revenue, then 1% |
| Store fees | 15% (small business, subscriptions) |
| Stripe | 2.9% + 30¢ (US cards) + about 0.7% Billing |
| Hardening (recommended free set) | $0 (Cloudflare Pro optional, about $20–25/mo) |
| Railway | As now, plus one service for Expo web |

Prices were checked on 10 Dec 2026 from the sources at the end. Several come from third-party summaries, so confirm each on the vendor's page before signing up.

---

## 13. Effort, roughly

For one developer working with Claude. These are rough sizes, not commitments.

| Phase | Estimate |
| --- | --- |
| 1 Test hardening | 2–3 weeks |
| 2 Workspaces, core, server split | 2–3 weeks |
| 3 Endpoints, sign-in (anonymous, Apple, Google, passkey, code), version gate, bundle minimisation | 3–4 weeks |
| 4 Shell plus every-platform groundwork; Explore, item pages, sign-in, account, leaderboards, share pages | 4–5 weeks |
| 5 Link | 2 weeks |
| 6 Combine rebuild (the controller can overlap 4 and 5) | 5–7 weeks |
| 7 Web move and admin | 3–4 weeks |
| 8 Push (server, local, admin preview) | 1–2 weeks |
| 9 Payments (RevenueCat, Stripe, entitlements) | 2–3 weeks |
| 10 Release | 1–2 weeks, plus review time |
| Hardening (spread across phases) | 2 weeks |
| **Total** | **about 6–9 months** |

## 14. Risks

- **SEO on Expo web.** Server rendering became stable only in SDK 58 (Nov 2026). Prove item pages against search-engine HTML and Lighthouse before moving `/i/*`. Keep those paths on Next until they pass.
- **Engine drift between clients.** Mitigated by the shared core, fixtures on every client and the version gate.
- **Audio** may not feel the same on native. Spike it early; samples are the fallback.
- **Drag feel on Android.** Use gesture-handler and Reanimated on the UI thread, and test on a low-end device from day one.
- **Alpha dependencies:** `@expo/app-integrity`, and DOM components for admin. Wrap both behind our own interfaces.
- **App review:** payments (D4), account deletion (exists; add Apple token revoke), Sign in with Apple offered alongside Google (D5).
- **Account merges** when an anonymous player upgrades into an email that already has an account. Test it in 1b and 1a before it ships, because a bad merge loses collections.
- **A long double-running period.** Next and Expo serve the web side by side from the end of Phase 4 until Phase 7 finishes. Keep it short by moving whole paths, not single features.
- **Combine comes last and is the biggest piece.** Start its controller during Phases 4 and 5, so the board work in Phase 6 starts from a tested core. The store release waits for it, so a slip there delays launch.

## 15. First steps

1. Set the Patron price and perks (D4). Confirm D6 (EAS), D9 (hardening spend) and D10 (privacy page).
2. File Phase 1 (1a to 1e) under a parent "Universal app" task. Start with 1a and 1c.
3. Spike in parallel, each time-boxed to a few days and thrown away afterwards:
   - Expo web server rendering of one item page, compared with Next's HTML;
   - `react-native-audio-api` running the Combine synth on a mid-range Android;
   - a gesture-handler drag on a 6×6 board.

---

## 16. Port log: decisions and fixes made while you were away

The rules these decisions add up to are kept, current, in the app design spec (`docs/11_12_2026-APP-DESIGN.md`, T-0576); this section keeps the dated history.

You asked (10 Dec 2026) for the port to be carried to parity with the web, with decisions made and noted here for later review, and every fix recorded here. Decisions marked **Claude's call** are open to reversal; each names its task. Anything that adds a paid service, changes pricing, privacy or what is public is not decided here: it waits for you, listed under "Waiting for you".

### Decisions (Claude's call, for review)

| # | Decision | Why | Task |
| --- | --- | --- | --- |
| C1 | Link uses layout C (vertical bowtie): goal strip pinned, "takes" row above the current item, "leads to" row below, feedback line and Undo / Hint / "Give up · show the way" at the bottom; one fixed screen, no vertical scroll. | Your pick of the three prototypes; recorded here with the large-set choices below. | T-0555 |
| C2 | Large Link neighbourhoods: goal and latest hint pinned first in their row (a new hint scrolls back to them); a two-row sideways grid above 8 items; a "See all N" grouped sheet (also the screen-reader path); no per-type filter pills. | Fits steel (60 outputs, 3 recipes) and water (63) on one screen with the tab bar; pills cost a line steel doesn't have and hide options. | T-0555 |
| C3 | Free-play par counts every link, like the daily; the established/strong filter is only a gate that a well-established route exists. | Makes par equal the hinted route and "show the way". Before, par could be shorter than any route hints would take. | T-0556 |
| C4 | Free play refuses a closed hub at either end (400 `closed_hub`), and one closed-hub rule (`linkClosed`: only the puzzle's ends opened) covers par, moves, hints, neighbours and give up. | Hints were null from hub starts; normal play can never stand on a hub. | T-0556 |
| C5 | Native requests keep their cookies in device storage and send them explicitly (`apiFetch`, `apps/app/src/lib/cookies.ts`), also as `x-cookie`, which the dev proxy turns back into `Cookie`. | Expo Go kept no guest cookie and dropped a hand-set `Cookie` header. The API server reads `x-cookie` itself once the app talks to it directly (Phase 3). | T-0547 |
| C7 | Link keeps layout C (your pick); the near-identical bar applies to Combine. Link still matches the web's copy, tiles, colours, feedback, result card and share text. | You scoped "as close to identical" to Combine. | T-0555 |
| C8 | Link copy matches the web word for word (tips, closed and not-a-link messages, "Head for X." hints, give-up confirm, result lines, kicker, guest rank row, button order Hint, Undo, ending); the feedback line reads "Closer." / "Level." / "Further away.". | Parity. | T-0555 |
| C9 | Link keeps two deliberate differences from the web: the daily ending button says "Give up · show the way" (your wording), and an empty hint says "No hint from here." (the web stays silent). | Your label; silent failure reads as a broken button on a phone. | T-0555 |
| C10 | Until the app can sign in (Phase 3), a saved daily Link result shows "Saved · on today's leaderboard" instead of "#N of M today". | The app can't look up the player's rank yet. | T-0555 |
| C11 | Link's start card lays start and goal out as compact rows; the board uses 80pt cards and 48pt buttons, and scrolls slightly rather than clipping if a case doesn't fit. | Worst cases fit above the tab bar on a 390x844 phone. | T-0555 |
| C12 | Thin clients ask for `?view=thin` on Combine's run start and finish (the client view, affordances, visible items and score season; no seed or rng). Without the query the web's shape is unchanged. New dev-gated `GET /runs/[id]/item` (detail card: only what the player has found, the web's DetailCard rules) and `GET /runs/[id]/book` (collection by kind). | Keeps the engine's state on the server (D14) without breaking the web client before Phase 7. | T-0557 |
| C13 | The daily's host theme comes from `/api/combine/daily/status` (`theme`), not a hard-coded "everything". | Correctness; follows admin's daily config. | T-0557 |
| C14 | Combine best score in the app: kept per mode, theme and score season on the device, and taken from `/api/account/stats` when signed in. | The web's in-game best is device-only; stats is the server-backed one. | T-0557 |
| C15 | After an engine bump mid-run, the app banks the run through `/finalize-legacy`, starts a fresh one and shows the web's T-0313 notice as a dismissable banner. | Same guarantee as the web: a finished run always reaches the leaderboard. | T-0557 |
| C16 | Combine sound in the app: render the web's synth voices to sample files once (our own assets, generated from the same synth code) and play them with `expo-audio`. | Live Web Audio synthesis doesn't exist in React Native, and `react-native-audio-api` isn't in Expo Go. Same sounds, no paid service. | T-0557 |
| C17 | The app's item page follows the web's Explore page: focus card with stats, tier and kind pills, fact and "First appeared"; recipe switch; groups in the web's order, sorted by tier then name, with "+N more" folding; evidence pills and a sources sheet; "Report it"; the big-bang chain; Share with the public `/i/<slug>` URL. | Composition parity (D12). | T-0559 |
| C18 | The app's evidence sheet shows each link's real confidence. The web's sheet always says "Strong" (a web bug; fixed in the same pass, see the fixes table). | Accuracy over parity. | T-0559 |
| C19 | Taxonomy labels are copied into `apps/app/src/lib/taxonomy.ts` for now instead of importing `@made-of/core` (that needs a Metro config change); the app's public URLs default to `https://madeof.app` (override `EXPO_PUBLIC_SITE_URL`). | Smallest change; fold into `@made-of/core` with the Phase 3 typed client. | T-0559 |
| C20 | The leaderboard tab takes `?game=link|combine`; Link's result card opens it on the Link view. Segmented controls use a grey thumb in dark mode. | Parity and a dark-mode fix. | T-0559 |
| C21 | Account in the app follows the web's `/account` order (details, display name, reminder email, stats, manage with sign out and delete); signed out it shows the web sign-in pitch. Development builds get the web's keyless "Dev sign in" (the server route 404s in production) until Phase 3 sign-in. About, Method, Changelog, Pricing, Privacy and Terms open the web pages in the in-app browser. | Composition parity; the legal and info pages stay on the web (D18). | T-0559 |
| C22 | The site banner shows on every tab root and item page; the signed-in player's leaderboard row gets the web's tint and "You"; Explore uses the web's copy. | Parity. | T-0559 |
| C23 | App item screens add a Share button (the public `/i/<slug>` link, live items only) and carry no search field (Explore is one tap away). Evidence uses the native bottom sheet; feedback a page sheet so the keyboard behaves. Load errors show "Couldn't load this. Check your connection and try again."; details only in development. | Native affordances within D12. | T-0559 |
| C24 | `GET /api/account/collections` and `GET /api/account/combine` share one loader each with the web pages (`src/lib/stats/account-views.ts`), return only what the page renders (no seeds, rng, state or engine fields; live items only; items carry `slug` and `code`, and their pictogram markup so a grid makes no request per tile), and are the only `/api/account/*` routes on apps/server so far. | Phase 3 data endpoints; the web and app can't drift. | T-0560 |
| C25 | The app shows account dates in the device's time zone; the web shows UTC. Signed out, the two pages say "Sign in on the Account tab to see …" instead of redirecting. Run rows put the score under the theme line. | A phone's own day reads right to its owner; the web's side-by-side row wraps badly on phones. | T-0560 |
| C26 | Combine thin view gains additive fields: `discoveries` on each move (`firstLifetime`, read before the move's write, scoped endless or daily; guests always true; plus the fact), `ready` (reachable recipes, the web's `reachableNow`), `promoteN`, and on `/book` the collectable catalog (names and pictograms only, never recipes, as the web shows) plus `discovered`. | Lets the app show the web's first-find card, recipes button, promote count and collection without the engine on the device. No reducer change. | T-0557 |
| C27 | Combine's daily gate stays an in-place cover over the board, not a swipeable sheet; Sound and Haptics are native switches in More; hold and recipe chips are 36pt (web 30px) for touch. | A commitment gate shouldn't swipe away; native controls; touch targets. | T-0557 |
| C28 | Combine: Issue and Report open the web's "What's off?" picker (the item or one of its recipes; thin detail rows carry `recipeId`); How to play is the web's carousel with every animated glyph (Reanimated, frozen under reduced motion), shown in a native bottom sheet; the collection shows mastery (`/book` adds `mastery` from the web's `computeMastery`); not-found pictograms draw as ink outlines so they read in dark mode. | Near-identical bar; the sheet is the only liberty. | T-0557 |
| C29 | Combine's guided tutorial replays on the server, not from a recording on the device: stateless `POST /api/combine/tutorial` takes `{lesson, log}` and replays it from the lesson's preset board with the web's own `tutorial.ts` (lessons, rails, steps) and the reducer on the closed tutorial bundle. No identity, storage or collection writes; dev-gated with the other thin routes. `GET /api/combine/tutorial-seen` lets the nudge follow the account. All 11 lessons, the coach card, spotlight, demo hand, nudge and Replay tutorial match the web. | The web's lessons accept many moves, so a fixed recording would narrow them or ship every branch; replaying the web's code can't drift. Overrides my earlier "scripted" call. | T-0557 |
| C30 | Combine sound in the app: the web's synth (Classic pack, piano palette) rendered offline to 16 short WAV samples (`apps/app/assets/sounds`, 2.1 MB) by `scripts/render-combine-sfx.mjs` (rerun after any change to `src/combine/audio/sfx.ts` or `core.ts`; effects only, no music; the web's default pack and palette; the `expo-audio` plugin set with no microphone permission or background audio), played with `expo-audio` on the web's event table (five place notes, fuse rising ×1–×4, discover, unlock, age, ship, nope, crumble, over). Players load lazily, nothing loads with Sound off, no background audio, mixes with the player's music, silent with the ringer off on iOS. | Same sounds as the web without live synthesis (C16). | T-0557 |
| C31 | Combine motion follows the web's timeline (fuse 300 ms, pop 420 ms on the web's overshoot curve, ship 380 ms, chain arcs 1100 ms or 520 ms solo, ×N chain and "Close call!" pills, discovery sparkle, points float, crumble tumble, nope shake, placed pop), with sounds and haptics on the same beats. Two liberties: chain ingredients stay drawn until their step fuses (the web flickers them out for 720 ms), and the spark and halo are ink discs and rings since React Native has no radial gradients. Reduced motion keeps the timing and drops the movement. | Near-identical bar. | T-0557 |
| C32 | Combine in the app has no tip line outside the tutorial, matching the web on phones (`.cbtip` is hidden under 600px). The web's drag ✓ / ✕ badge comes to the app through a server-computed affordance (which cells a held tile would match; the web already computes this in every browser). | Your call (11 Dec 2026); phone parity. | T-0557 |
| C33 | Combine's header trial (D20): native menus via `@expo/ui` MenuView (SwiftUI Menu / Compose dropdown) on RN triggers in the header title and right slot, not Stack.Toolbar (no centre slot, Android needs a bitmap icon); SF Symbol icons on iOS only. In the tutorial ⋮ opens the More sheet (the lessons walk through it). End run confirms with a native alert. The daily's turns label shortens to "turns". The ×N chain pill stays at the top of the board. App-only messages (server unreachable, run ended elsewhere, rate limit, clock, bank) go to the dismissable banner for 6 s; the move summary and "Nothing comes of that." are screen-reader announcements only, as are helper-mode instructions. | Trial layout; phone parity with the web's hidden tip. | T-0561 |
| C34 | Drag ✓ / ✕ badge: thin affordances carry `onOk` (for each tray and hold slot, the occupied cells where a drop combines, by the web's `matchOn`, found or not); the app applies the web's `captureOver` rule on the UI thread with the web's badge look and a light haptic on each change. No board-sourced variant (the app's Move is tap-to-tap). | Phone parity; reveals only that a drop fires, which every browser already computes. | T-0557 |
| C35 | Link's header (D20): "Daily Link #N ⌄" / "Free play ⌄" as a MenuView title menu like Combine's; right: the compact Combine chip when a run is in progress, then ? (How to play for the mode showing). The Daily/Free switch and the board's ? leave the body. | Trial layout; one menu approach for both games. | T-0561 |
| C36 | Combine's header title is two lines and one menu trigger: the mode (truncates first), then the score in bold mono with "· best X" (daily: turns, "N of M found", "· done"); capped at 220pt. The score counts up over 400 ms and pulses on change (skipped under reduced motion); the web's score doesn't animate. | Your layout; the pulse keeps a small score noticeable. | T-0561 |
| C37 | Combine's wipe (web and app): unlock unchanged at Level 3; it now costs every helper charge (all set to 0) instead of a level, keeps score, level, hold capacity and discoveries, and needs at least one charge in hand, so it can't become a free repeated escape. `ENGINE_VERSION` 14 → 15 with regenerated fixtures. | Your idea (players see levels, not chapters); the guard is my addition. Landed: undo charges aren't counted (not saved with the run); web copy "Wipe the board. Costs all your helpers." / "Unlocks at level 3." / "Needs at least one helper." | T-0564 |
| C38 | **Parked (your call, 11 Dec 2026).** Combine's speed in the app: hide latency rather than ship recipes ahead. A drop on a cell the server already marked as matching (`onOk`) starts the web's fuse phase, haptic and sound at once; the pop follows the answer (known recipes may pop optimistically and reconcile); a refusal rolls back. A dev-only latency readout (round trip and `Server-Timing`). Deeper work (server region, connection reuse, payload size) waits for a real deploy, since dev numbers mislead: on 11 Dec 2026 the dev server answered moves in 90 ms median (213 ms p90) while the Expo tunnel added 250–350 ms per request with spikes over 2 s. | Sending the board's recipe set would reveal undiscovered outputs (D14's reason for the server engine); the fuse phase is 300 ms, enough to hide most of a round trip. | T-0557 |
| C39 | App item pages show the web's phone bowtie (from `/explore/<slug>`): three columns at 1 : 1.32 : 1, recipe switch, groups in the web's order, chips with evidence dots, the compact focus card (no "First appeared", as the web on phones), wires with each link type's dash. Each side column scrolls on its own (up to 52% of the screen, 320–460pt; replaces "+N more", your call) with wires that follow on the UI thread and fade at the edges; long-press a chip for a details sheet (D21). Report moves to a header flag beside Share (your call); the big-bang chain is vertical under "The most direct path." (your call). | Composition parity plus your changes. Confirmed on your phone 11 Dec 2026 (scrolling columns and wires). | T-0562 |
| C40 | Combine pickers: the server sends only what the web shows (`thinClientView`): an option's output only if the player knows it, ingredients only for the which-recipe picker; option order comes from the engine (found this run first, then the rest shuffled by the run's rng, the same for every daily player), so not alphabetical: the web doesn't sort either. Pickers are bottom sheets; only promote can cancel (as on the web), and a forced picker re-presents if swiped away. The tutorial nudge is a small sheet. | Spoiler fix; web parity on order. | T-0557 |
| C41 | The Explore tab root (D22): title, the web Explore blurb, one search field filtering the A–Z list locally (the web's search is only prefix and substring, capped at 10, so a local filter finds the same and more), pinned letter headers, a touch-and-drag letter rail with a light tick once the field scrolls away, capitalised names with tier badges. `GET /api/items/directory` (live, non-canary, no links, ~38 KB for 399 items, edge-cached) is shared with the web's `/directory`; pictograms load per visible row. | Your D22; native list affordances. | T-0563 |
| C42 | Combine's mode menu switches as soon as you pick (a native menu item is the confirm; the web adds a Confirm button); the run you leave stays active, as on the web. Unseen themes get a "New" subtitle in the Theme submenu, since native menu items can't carry the web's dot. | Native menus; parity of information. Native title and theme menus confirmed on your phone 11 Dec 2026. | T-0557 |
| C43 | Restart current run banks a run that has a score before starting a new one (web and app); the confirm says "Your N points will be saved." with "Save and restart". A run with no score restarts as before. The web waits for /finish to land before dealing the new run. | Your call (11 Dec 2026): Combine is a high-score game, and End run could already bank without penalty. | T-0569 |
| C44 | Item pages list inputs and outputs under the bowtie, from the same view the bowtie loads (no extra requests): grouped by link type and by recipe ("N ways to make it"; recipe-independent links under "Whichever way"), rows sorted by tier then name, groups fold after 5. Tapping a row opens the item (no arrow button); a trailing confidence pill opens the evidence sheet. Rows say "sources" or "no sources yet" rather than naming them (naming would cost a request per row). | Your call (11 Dec 2026): the enumerated view with sources, tiles open their pages. | T-0571 |
| C45 | The OG images (`/combine/og`, `/link/og`, `/i/[slug]/opengraph-image`, the daily card, `apple-icon`) stay in Next for now. Moving them means adding `@vercel/og` with its wasm and font assets to the server bundle, and the item image is a Next metadata file that writes the `og:image` tag. Next stays the web UI until Phase 7, so this doesn't block Phase 2; baselines are saved for when they move. | Not a clean move; no user-facing change. | T-0567 |
| C46 | Combine's sheets (pickers, Recipes, Hold, Helpers) drop their Close buttons: swipe down or tap the dimmed background to dismiss, as native sheets do. Dismissing a picker cancels the move exactly as Close did; each sheet keeps its grabber and answers VoiceOver's escape gesture. | Your question (11 Dec 2026); native sheet convention, D21. | T-0557 |
| C47 | Combine sound in the app matches the web's menu: six music tiles and four effect packs with the web's copy and pictograms, a volume slider, music ducking under effects (the web's values). The palette follows the track, as on the web. The web's generative tracks are rendered offline (`scripts/render-combine-music.mjs`) as seamless loops of about 80 s; effects and music ship as AAC (4.2 MB in all, ffmpeg required to regenerate). Sound follows the silent switch and mixes with the player's music; music fades out when Combine loses focus or the app backgrounds. Chimes plays at its chapter-0 density (the web's gets busier). Replaces C30's effects-only set. | Your call (sound menu with music and all effects options); D21 (no Done button). | T-0575 |
| C48 | Combine's "Your scores" (⋮ More, D24): signed in, the Run history page's personal bests and recent runs (`/api/account/combine`); signed out, this device's bests for the current theme with "Sign in to keep your scores". The mission row's level progress is a 3pt bar under the missions. | D24 trial. | T-0557 |
| C49 | Account has no Sound or Haptics switches and no haptics tester, development builds included. Sound and haptics are game settings: Combine's ⋮ More keeps the web's Haptics switch and the Sound sheet; the phone's silent switch and system haptics setting cover everything else. | Your call (11 Dec 2026). | T-0577 |
| C50 | Link's result card follows the web's LinkResultSheet: centred, an ink-bordered rank row with a chevron, boxed stat cells, and "Play Combine's daily" beside Share. The app adds the route taken under the squares, since there's no board behind the card. | Parity (C7); fits 375pt. | T-0584 |
| C51 | Link's rank row: "… ranking", then "#N of M today", falling back to "Saved"; tapping opens the Link board. Guests on a silent anonymous account are ranked privately against the public board ("#N of M today · sign in to appear on the board"), never on it. A failed save offers a retry. | Web parity; runbook 5a. | T-0584, T-0577 |
| C52 | A Link give-up shows the web's panel (the way, the countdown, Combine's daily) with no stats. A restored give-up asks the server for the way again. | Web parity; fixes an endless "Loading the way…". | T-0584 |
| C53 | Link's mode menu uses the web's titles ("Today's puzzle", "Free play") plus "Pick a new pair" in free play, without the web's descriptions. | Native menus have no subtitles. | T-0584 |
| C54 | The app doesn't open How to play by itself on the first visit; the start card does that job. | It would only cover the start card. | T-0584 |
| C55 | A missing or not-live item shows the web's 404 word for word: "404", "That page isn't on the map.", the "Maybe a typo…" line, "Start somewhere familiar" (the web's popular items) and "Or try a mode". | Parity; the old "Not found" was a dead end. | T-0590 |
| C56 | The item page shows the `/i/[slug]` "First appeared" row under the fact below the bowtie; the focus card stays compact (C39). | The app had no first-appeared date for the item itself. | T-0590 |
| C57 | Item share text comes from `itemSharePayload` (`packages/core/src/explore/share.ts`), previewed on `/admin/share` → Item pages. iOS gets `{message, url}`, Android one string. | Ways of working; the URL showed twice on iOS. | T-0590 |
| C58 | Explore's keyboard key is Go and opens the best match (exact, then prefix, then substring). | The web's Enter opens the top hit. | T-0590 |
| C59 | The evidence sheet drops its ✕ Close (C46). The evidence and details sheets are VoiceOver-modal and answer the escape gesture. | Sheet rules. | T-0590 |
| C60 | Daily intros share one pattern (Link's start card): kicker with the day's number and date, the goal as a headline, one scoring line, streak, best and yesterday cells when signed in, and a large Start. Counts only, never the targets; the list strip appears after Start. A finished day shows the result with Play endless and Share. Combine numbers its days from Link's day #1. | Your call (T-0582); answers stay on the server. | T-0582 |
| C61 | Fast is retired: hidden everywhere players see it, and the server refuses new fast runs with a 400. Old fast rows stay and read back; removing the engine's fast code is a later cleanup. | Playtests: endless and the daily are the game. | T-0582 |
| C62 | Combine's alerts are toasts over the game area, never inline banners: about 6 s (8 s for a rescued-run notice), except "Pull down to try again", which stays until dismissed or retried. | An inline banner pushed the board and tray off the screen. | T-0582 |
| C63 | The board area has no minimum height and clips; the board sizes to the space that's left. | `minHeight: 200` made content above it overflow the frame. | T-0582 |
| C64 | Combine daily streak = consecutive days with the core list complete, ending today or yesterday; an incomplete or missed day breaks it. | Mirrors Link's solved-day streak. | T-0582 |
| C65 | Revises D23 (T-0596, your call): under the board go History, Recipes, Helpers (three equal 40pt buttons, "History N" where Hold was), then the hold tray, then the dealt tray; the history strip above the board is gone. The web uses the same order. | The hold back on the board, beside the tray, so both drag sources are together; History moves behind a button. | T-0596 |
| C66 | The hold tray is the old history strip's bordered box: filled slots plus dashed empties up to the capacity, tiles 30pt at most and sized to the measured width so 16 fit one row at 375 (about 16pt each). A "Hold / N held" tally shows only when there's room. Hold tiles drag or tap-then-cell like tray tiles; the hold sheet is gone. | One row at max capacity on a 375pt phone. | T-0596 |
| C67 | Pull is a helper that opens History in pick mode ("Pick something to pull into your hold"; tiles that can't be pulled are locked; a tap pulls and closes). The plain History sheet and the item card drop their pull controls. It's off when there are no pulls, the hold is full or nothing is pullable. The app judges "pullable" from the view (shelf = finished, the tool flag), so there's no contract change; the server still decides. | Your call: browsing History is just looking. The card's Pull was the only other way in. | T-0596 |
| C68 | Pluck is "Stash" wherever players see it (helper rows, VoiceOver/aria labels, the tip line, level-up toasts, the last-chance sheet, the tutorial). Engine names (`pluck-hold`, `state.pluck`) stay. | Your call; "Pluck" and "Pull" read alike. | T-0596 |
| C69 | Tutorial: lesson 1 points at the History button; the hold lesson says the hold is "the row just above your tiles"; "Your history" is now open History, close it and open Helpers, choose Pull (new signal `pull-open`), tap the flour, place it; "More helpers" says Stash. Spotlight zone `shelf` became `history` and `pull` is retired (the app still accepts `shelf` from an older server). | The lessons must match the new layout and names. | T-0596 |
| C73 | Kind and ship missions show the web's "Ones you know" examples in the Journey sheet: up to five items the player already has (this run's finds newest first, then their collection), never the rest of the kind. The server works them out from the bundle and sends them as `affordances.missionExamples` (mission id → ids); the app gets no kind lists. One helper (`packages/core/src/combine/mission-examples.ts`) picks them and holds the notes, for the web and the server. No reducer change, no `ENGINE_VERSION` bump. | Your call (T-0594): match the web; D14 keeps undiscovered items off the device. Affordances, not the view: they're derived from the bundle each move like `ready`, and every route already catalogs their ids. | T-0594 |
| C74 | The examples are manifest tiles in the usual four columns, so five wrap to four and one, as the web's chips do at 375. The notes for kind, ship and fresh missions come with them. The make mission's item card (pictogram, kind, fact) isn't ported yet. | Spec's one item grid; the web wraps the same way at phone widths. | T-0594 |
| C75 | The tutorial coach card has a fixed height (T-0600, your call): Next moves into the header beside an icon-only Lessons button, the lesson title leaves the header (it's in the Lessons list and the VoiceOver label), the last step's replay button goes (Restart is in the Lessons list), and the tip shows in two lines at most. Every tip was cut to 88 characters or fewer (shared copy, so the web reads the same), enforced by a test. |
| C76 | Sheets show the tutorial coach card only for steps about them (T-0601): the More menu opened mid-lesson showed the coach card on top. In More, Your scores leaves the Collection spotlight wrapper so every row keeps the sheet's 10pt gap. |
| C77 | The tutorial hides the progress strip ("Ch 1 · 0 found") except in the Missions lesson (T-0602), matching the web; the board gains the strip's height. |
| C78 | Admin step-up applies to writes from the app only (T-0603): the app marks native requests with `x-made-of-client: app`, and those admin writes need a step-up recorded for the session within 5 minutes (`admin_step_ups`, `POST /api/admin/step-up`) or get 403 `step_up_required`. The web admin is unchanged. The server can't verify Face ID; this guards an unlocked, unattended phone, not a hostile client. |
| C79 | The app's step-up: Face ID or fingerprint with passcode fallback (`expo-local-authentication`), remembered in memory only for 4.5 minutes, retried once on a `step_up_required`. A phone with no passcode can't make admin changes. The module is loaded only when a write needs it, so older builds keep the read-only screens. |
| C80 | The audit log (`admin_audit`) is written by the admin gate itself, so no admin write goes unlogged; a wrapper (`withAdminAudit`) fills in the status and target id. Who, method, path, target, status, when: never the body. Reads and refused non-admins aren't logged; refused step-ups are, as 403. A failed audit insert is logged and the write goes ahead. List at `/admin/audit` and in the app. |
| C81 | "Short admin sessions" from D16 is not done yet: the 5-minute step-up is the guard on app writes for now. |
| C82 | The review queue reads drafts and review items from the existing items route; publish and unpublish use the same routes as the tree (T-0604). Publishing toasts with Undo. |
| C83 | The phone item editor (T-0605) sends only the fields that changed. The web form sends every field, which reloads the graph and ends Combine runs using the item; a fact or tag edit from the phone does neither, and the screen warns when a change will. |
| C84 | The Combine daily screen shows the setup read-only; day pins, hand-picked lists and setup changes stay on the web. Reroll is a dry run until Save; a missing day gets Fill. |
| C85 | Share previews are built in the app from the same `packages/core` functions as `/admin/share` (the Combine share samples moved to `packages/core/src/combine/share-presets.ts`); images load from the site, never cached. Emails show subject, text and Send test; the HTML opens `/admin/email` in the in-app browser (no web view module). |
| C86 | The app goes to version 1.0.1 for the build carrying `expo-local-authentication`, so updates for it never reach the 1.0.0 build that lacks the module. |
| C87 | Short admin sessions (T-0607, replaces C81): admin access from the app lapses 15 minutes after the last Face ID check. App admin reads need a step-up within 15 minutes, writes within 5; the account's sign-in itself isn't shortened (that would mean a new email code every time). The web admin is unchanged. |
| C88 | The graph audit on admin writes refuses only problems the write introduces (T-0606). It used to refuse any shape-changing write while the graph had an orphan anywhere, so one unlinked draft blocked unrelated deletes and edits. When the audit is dirty, it's compared with the committed graph (read outside the transaction); the 422 lists only the new offenders. |
| C89 | The endless Journey sheet matches the web's MissionJourney (T-0610; completes C74). The mission log already reached the app in the thin view (only `lifetimeKnown` and dealer internals are held back), so only the make mission's fact is new: `affordances.missionFacts` (target id → fact, open make missions only; optional in the contract). No reducer change, no engine bump. Sizes taken from the web's computed styles at 390, not by eye; the kind/ship examples are now the web's small chips instead of four-column manifest tiles (they overflowed). |
| C90 | App Review signs in with a fixed code on one review address (T-0609): `REVIEW_LOGIN_EMAIL` + `REVIEW_LOGIN_CODE` in the server env, never the repo, off unless both are valid. Better Auth's `generateOTP` returns the fixed code for that address only, so it is stored hashed with the normal expiry, attempt and rate limits; nothing is emailed. The address skips the invite gate and is never staff (the admin gate ignores its role), because the code is shared with Apple. Chosen over a readable inbox: no mail setup and nothing to forward; the risk of a long-lived code is bounded by the limits and by unsetting the vars between reviews. |
| C91 | A varied early game in endless (T-0615, `ENGINE_VERSION` 16). Everything traces back to the big bang, so a new player could only complete stars and elements: 66% of their first missions and 61% of their starting board were elements or cosmic. Now each fresh endless board seeds the ingredients of one ordinary recipe (not a root kind, 2–3 parts, no tools; leaning away from mineral outputs and element ingredients), placed apart; starter picks count root kinds and repeated kinds for less; mission draws weight targets and kind missions away from root kinds, kinds already on show and kinds made twice this run, and offer "make N new things" when every makeable target is a root kind. Measured over 200 fresh Everything runs, first 40 turns: element/cosmic missions 66% → 18%, starting board 61% → 42%, foods found 110 → 248, distinct kinds made 5.8 → 6.4. The daily and tutorial are untouched (their fixtures differ only by the version stamp). In-flight runs are banked by the bump. |
| C92 | The Combine daily intro shows today's core tiles and the ★ bonus row before Start, and offers the tutorial ("Tutorial" beside "How to play"). Supersedes C60's "counts only, never the targets". The tiles aren't tappable until Start. | Your call (12 Dec 2026). The daily ranks on turns, which only count after Start, so seeing the list first gives no edge; the recipes (the answers) still never leave the server. | T-0640 |
| C93 | **Superseded by C94 (same day).** **Combine runs on the device** (endless and the daily). Supersedes D14 for the app: `GET /runs/[id]/local` sends the run's whole engine state and its theme bundle (recipes, seed and rng included; ?have= skips a bundle the app holds, and the app keeps the last one across launches); the app applies every move at once with the server's own reducer and answers itself in `/move`'s shape, so the board, its animations and the controller are unchanged; `POST /runs/[id]/moves` takes up to 64 moves after 500 ms idle (at once at 12, at the run's end, on background, before finish, a detail card or the book), replays them from the server's stored state, saves once and compares state hashes; a differing hash resets the app to the server's state. The engine moved to `packages/core/src/combine/engine` (`src/combine/*` re-export it). The thin path (one request per move) stays as the fallback for an app on another `ENGINE_VERSION` or when /local can't be reached at load; the waiting shimmer only shows there. The tutorial still replays on the server. | Your call (12 Dec 2026): players found it unplayable. A move took a round trip (~200–300 ms Perth–Singapore on mobile, measured in production: 55–100 ms of it server time), so every drop shimmered and the fuse, arcs and ship played a beat late. Cost, accepted: a player who digs into the app can read the recipes and work out the daily; scores, discoveries and leaderboards still come only from the server's replay. To reconsider later. | T-0645 |
| C94 | **The app predicts Combine moves from the board's recipes only; dealing and every random choice stay on the server.** Supersedes C93's whole-theme download (same day). `GET /move?predict=1` adds the run's state with the rng blinded and the "kit" (recipes within reach of the tiles in play, 3 chain steps out, with their theme order); `POST /move { predict: true }` adds the blinded state's change and the kit's new recipes. The app runs the server's reducer on those: a blind rng skips the deal, the next mission and game over, and any other random draw (level-up grants, an auto-picked alternative, a "?" picked before the server's order) makes the move wait for the server. Predicted moves are sent in order in the background; an answer that differs is adopted. `/runs/[id]/local` is removed; `/moves` stays, deprecated, for phones on the T-0645 update. Architecture: `docs/runbooks/12_12_2026-COMBINE-PREDICTION.md`. | Your call (12 Dec 2026): "dealing should stay on the server, it's really just recipes that we need for the speed up". The phone never holds the seed or the whole theme; over the recorded runs 98% of predictable moves are predicted, all exactly, with about 7% of the theme's recipes per board. | T-0647 |
| C95 | **Focus, selection and drop targets glow instead of thickening a border; a long picker opens full height.** `components/glow.tsx` draws a halo as box shadows (no layout space), blooming in then breathing, still under Reduce Motion. It replaces the thicker borders on the board's drop cell, the hold tray under a drag, Link's goal and hint cards and the armed helper row, and the picked-up tile's ring (whose Reduce Motion version thickened), and the tutorial's focus: the zone spotlight (`Spot`, was a ring and ripple) and the guided cell. Pickers keep a card per option ("?" included: it shows the size of the prize); one taller than the screen opens full height and scrolls instead of measuring all its content to fit, and every picker opens in the move's frame with cards sized before drawing. | Your call (12 Dec 2026): thicker borders shift layouts, use "delightful glowing" animations instead, tutorial focus too; a flower promote opened 36 "?" cards and lagged, and every card stays. | T-0648, T-0649 |
| C96 | **Combine's panels are unified.** One `Sheet` with its grabber for every panel, closed by a swipe (no ×, no "Back to the game", Feedback no longer a page sheet), a shared `SheetHeader` (kicker, title, optional note) and `SectionHead`, one padding, and "game" for "run" in player copy. History and Pull lose search and group every sort (A–Z by letter, Newest by the turn first had, Level); Helpers become a 3×3 icon grid where a hold explains. The engine records `historyTurn` (additive, ENGINE_REVISION 2). The web keeps its own History and wording for now. | Your call (13 Dec 2026): approved the "Combine app: unified panels" canvas, LGTM, do it. | T-0692 |
| C97 | Fast is removed entirely, not just hidden (C61): the engine's `Mode` has no fast, the server builds no fast bundle and answers a fast start with a plain 400, the contract's modes are endless and daily, the web has no fast code, and old Fast share links aren't results. Old fast rows stay in Postgres but every read skips them (stats, bests, totals, run history), and nothing deletes them. | Your call, 13 Dec 2026: it will never come back. | T-0748 |
| C70 | Alerts outside Combine are toasts too, through one app-wide host: `toast.error(msg)` / `toast.show(msg)` (`lib/toast.ts`), drawn by `ToastHost` (`components/toast.tsx`) in the root layout with C62's look and gestures. One at a time, a new one replaces the last; about 6 s, except one with an action ("Try again") or a sticky "Pull to try again", which stays until dismissed, acted on or cleared by its code. It sits under the focused screen's header (`ToastAnchor` in the `Screen` frame and Link's frame reports the header height), else under the status bar. A native sheet covers the root view, so a sheet that can raise a toast mounts its own host (the evidence sheet); the newest host draws. Combine keeps its own controller and `AlertToast` copy until T-0596 lands; folding it onto the host is a follow-up. | Your call (T-0593): errors become toasts, one host, no layout shift. Moving Combine now would collide with T-0596 in the same files. | T-0593 |
| C71 | The site banner is one static strip pinned at the top of the app (root layout), under the status bar: the web's full-width `.sitebanner` with an ink rule under it, the same tones. It shows on every screen except Combine's, as the web suppresses it on `/combine`; screens sit below it (a nested safe-area provider, so their insets start under it). Dismissal matches the web: × only on a dismissible banner, remembered per banner id on the device. It's fetched once, re-read after 5 minutes on a route change or return to the foreground, and on every pull-to-refresh. Not a toast: it never hides itself or floats over content. | Your call (T-0593): one place, app-wide, static; web parity for suppression and dismissal. | T-0593 |
| C72 | What's a toast and what stays: toasts for Link's failed move, undo, hint and give-up (the status line no longer shows errors), Link's share result ("Copied…", "Couldn't share from here."), free play's refused pair, the evidence sheet's load error (with Try again; the pair, confidence and note stay), and Account's failures (session check, reset, delete, notifications, name, dev sign-in). Stay put: a screen with nothing to show (`LoadState` with Try again, Link's board load error, the item 404), form errors inside the sign-in and feedback sheets (they belong to the field, and the sheet covers the host), Link's rank-row "Couldn't save the result. Try again" (it's the retry control), and the Account build readout. | Your call (T-0593): full-screen failures keep their own state; a field's error sits by the field. | T-0593 |
| C6 | Combine on the phone drops the "Drag a tile onto the board…" tip. | Your call. | T-0557 |

### Fixes and bugs

| Date | Bug | Fix | Task |
| --- | --- | --- | --- |
| 10 Dec 2026 | Combine in the app: "Couldn't start the game" (run start 200, then the view 401 "no identity"). | C5 above. | T-0547 |
| 10 Dec 2026 | Free-play Link hints came back null for every pair starting on a closed hub; par could differ from the hinted route. | C3 and C4 above; tests in `src/graph/link.test.ts`, `apps/server/src/link.test.ts`, the Link contract. | T-0556 |
| 10 Dec 2026 | Now-playing overlay crashed with "Rendered fewer hooks than expected": the React Compiler treated a store helper's `.use()` as React's `use` and cached it. | Replaced with a plain `useTabBarHeight()` hook; root wrapped in `SafeAreaProvider` and `GestureHandlerRootView`. | T-0552 |
| 10 Dec 2026 | Stack headers covered the top of pushed pages; the now-playing bar overlapped the tab bar after back navigation. | `SafeArea` component; tab bar height measured by a focus-gated probe and recomputed per route; iOS 26 uses the tab bar's bottom accessory. | T-0552 |
| 10 Dec 2026 | A free-play Link pair saved before the closed-hub fix (water, steel…) got 400 with only "Try again", a dead end. | The error state offers "Pick another pair" (`apps/app/src/screens/link/link-screen.tsx`). | T-0555 |
| 10 Dec 2026 | After a hint came back empty, the previous hint's highlight stayed on screen. | `hint()` clears the highlight and says "No hint from here." (`use-link-game.ts`). | T-0555 |
| 10 Dec 2026 | Combine stall: after 3 quick drags the tray looked empty and End run showed nothing. Four causes: a drop during an in-flight move was ignored and its tile stayed parked over the board; no request timeout, so a hung fetch blocked everything; the result sheet was presented while another sheet was closing (iOS ignores it); a failed finish could never be retried. | The tile springs home when a drop is refused; 8 s timeout with same-sequence retry, and finish waits for the in-flight move; one-at-a-time sheet presenter; a failed finish resets to "Bank run". | T-0557 |
| 10 Dec 2026 | Combine resync: coming back to the app or a dropped connection left a stale board; 409s weren't handled. | Re-read the server's view on foreground, 1.5 s after a network error and on pull to refresh; sequence mismatch adopts the server's view, an inactive run resumes, an engine mismatch banks and restarts (C15). | T-0557 |
| 10 Dec 2026 | Combine tray tiles rendered about 28 px (the column's layout reported 13 px). | Tiles sized from the board area. | T-0557 |
| 10 Dec 2026 | Sign-out from the app got 403 from Better Auth. | The dev proxy sends an `Origin` on `/api/auth` POSTs and forwards PUT, PATCH and DELETE. | T-0559 |
| 10 Dec 2026 | Segmented controls showed the selected half as a pale block in dark mode. | New `selected`/`onSelected` theme tokens. | T-0559 |
| 10 Dec 2026 | Web: the Explore evidence drawer always said "Strong", whatever the link's confidence (it never received it). | `Bowtie` passes the edge's `confidence` to `EvidenceDrawer` (`src/components/bowtie/{Bowtie,EvidenceDrawer}.tsx`). | T-0559 |
| 10 Dec 2026 | Handle reroll, the reminder toggle and delete account couldn't reach the server from the app. | The dev proxy forwards PUT, PATCH and DELETE (logged with the sign-out fix above). | T-0559 |
| 10 Dec 2026 | Players saw raw HTTP errors and the API address on load failures. | `apps/app/src/components/load-state.tsx`. | T-0559 |
| 11 Dec 2026 | Web: `/account/combine`'s daily leaderboard card said "undefined found". | Reads `manifestFound` (`src/app/account/combine/DailyLeaderboardCard.tsx`). | T-0560 |
| 11 Dec 2026 | Collections listed items that weren't live. | `status = 'live'` filter (`src/lib/stats/collections.ts`). | T-0560 |
| 11 Dec 2026 | Combine: negative tile size on first layout (SVG warnings); toast cards nested buttons on web. | Clamp the measured size; toast cards restructured. | T-0557 |
| 11 Dec 2026 | Flaky Combine contract test: a random board sometimes made no discovery within 80 placements. | Pinned `x-dev-seed`. | T-0557 |
| 11 Dec 2026 | Combine's first sound render flattened every noise source (attack noise, the crumble hush) because it pinned `Math.random` for the whole effect. | Seeded random throughout, fixing only the note pick; all 16 samples re-rendered. | T-0557 |
| 11 Dec 2026 | Combine showed an empty two-line row under the top bar outside the tutorial (the tip line's reserved space, empty since C6). | The tip is a floating pill just above the board (covers the history shelf while it shows, taps pass through) and takes no space when empty; the board never moves while a tile is up. The tutorial's coach card keeps its slot. | T-0557 |
| 11 Dec 2026 | Combine's discovery sparkle often missed its tile: discovery events come before their combine, and the cell was looked up from the previous combine. Ships had no visual at all. | The web's `discoveredOuts` approach; the web's ship lift-and-fade with a "shipped +N" float. | T-0557 |
| 11 Dec 2026 | Combine's recipe chooser ("pick which recipe" / "pick one") and promote picker don't match the web (reported from the phone): thin borders, undiscovered options shown by name (a spoiler; the web shows "?" in random order, known ones alphabetically), and the dialog sat at the wrong layer. | Fixed (C40): the thin view sent `choosing.options` as full recipes and raw recipe ids in `affordances.ready` (which can spell the output); now cut to what the web shows, with opaque ready ids and a contract test that the tutorial's picker carries no output names. Pickers are bottom sheets with the web's look. | T-0557 |
| 11 Dec 2026 | Combine's History sheet had no search (an earlier call misread D17, which bans keyboard shortcuts, not text input) and its tile grid sat off-centre (more padding on the right). | In progress: the web's search in History and Collection; grids centred from the measured sheet width. | T-0557 |
| 11 Dec 2026 | Combine's sound options were missing: no music and no effects options, only one on/off switch (my earlier call). | In progress: the web's sound menu as a sheet, with the web's music rendered to loops and every effects option (your call, reversing C30's "effects only"). | T-0557 |
| 11 Dec 2026 | Combine's journey sheet (level and mission details) is thinner and plainer than the web's. | In progress: side by side and match. | T-0557 |
| 11 Dec 2026 | 11 Dec 2026 | 11 Dec 2026 | Web and app: Combine's result card said "Board full" even when the player ended the run early. | Headline is "Out of lives" (no lives), "Board full" only when every cell is taken, else "Run banked" (score above 0) or "Run ended". Web fixed in `GameOverCard.tsx`; app in `sheets.tsx`. | T-0557 |
| 11 Dec 2026 | Combine's "New to Combine?" nudge sat in the board column and squashed the board. | Fixed: a small sheet over the game; only the tutorial's coach card keeps a slot in the column (your call). | T-0557 |
| 11 Dec 2026 | Web (possible): at phone width the Explore page draws its bowtie wire paths (in the DOM) but none show in screenshots. | Not yet checked on a real phone browser; follow-up. | T-0562 |
| 11 Dec 2026 | Web and app: "From the big bang to X" could step backwards (complex cell: … lipids > brain > complex cell, though brain is made from complex cells). The chain used the Link game's undirected shortest path. | New directed `originPath` (forward edges only) in `src/graph/snapshot.ts`, used for the chain and "steps from the big bang"; all 399 items keep a chain, 89 changed (complex cell now via bacteria and mitochondrion). | T-0565 |
| 11 Dec 2026 | Combine: hold and recipe chips overflowed onto the Recipes and Helpers buttons; Helpers sheet text overflowed with no icons; Wipe wasn't disabled without helpers. | Hold box clips and scrolls its chips, buttons keep their width at full row height; Helpers rows follow the web's menu rows with its icons and copy; Wipe disabled without a helper. | T-0557 |
| 11 Dec 2026 | Combine's header mode menu lacked Fast, the tutorial, theme choice and restart. | Mode section (Endless, Fast, Daily), Theme submenu (fixed on the daily, as on the web), tutorial item; Restart and Share in ⋮ More with the web's confirm as a native alert. Fast mode is new in the app. | T-0557 |
| 11 Dec 2026 | Combine's guided tutorial in the app has many issues (reported from the phone). | In progress: lesson-by-lesson side by side with the web, every issue listed and fixed. | T-0557 |
| 11 Dec 2026 | App (iOS): tab pages stopped scrolling above the tab bar and now-playing bar, leaving a solid strip around them. | Tab pages scroll under both; content and scroll indicators are inset by the measured tab bar height; the tab bar uses the system's translucent background on iOS (Android unchanged). | T-0570 |
| 11 Dec 2026 | Phase 2 checks found: the web's `scripts/predeploy.sh` skips `compute-daily-difficulty` (CLAUDE.md and `package.json` say it runs); Next's rewrite proxy would cut long jobs off at 30 s once proxied. Railway logs show `combine-dailies-cron` got the sign-in page on 4–8 Dec (no schedule written) and has worked since 9 Dec (it caught up 3 days); the reminder cron is fine. | Server predeploy runs the full chain; `proxyTimeout` set to 300 s; web predeploy left as is (it goes away when the server owns predeploy). | T-0568 |
| 11 Dec 2026 | Phase 2d: the live site had no `CODE_SEED` (a random one each boot) and no `COMBINE_SIGNING_SECRET` (guest Combine cookies couldn't be issued); the server's forward to Next pointed at port 3000, but the web listens on Railway's 8080. | Both secrets generated into Railway unseen and shared with the server by reference; `NEXT_ORIGIN` uses 8080. `made-of-server` deployed: predeploy clean (difficulty measured 633/633), private health 200, origin lock holds. | T-0496 |
| 11 Dec 2026 | Phase 2d live: `SERVER_ORIGIN` set on the web (fresh build); the server's own predeploy and health check pass, and the hourly reminder cron's result appears in the server's log, not the web's, so proxied API traffic reaches it. | Rollback stays one variable plus a rebuild (`docs/runbooks/11_12_2026-SERVER-DEPLOY.md`). | T-0496 |
| 11 Dec 2026 | Combine batch 13 confirmed on your phone: drag-to-move, no page scroll or refresh during drags, the title menu's run-detail rows, picker swipe-to-cancel, History search. | — | T-0557 |
| 11 Dec 2026 | Sign-in on the app confirmed on your phone: guest play, email-code sign-in with guest runs carried over, sign out, one-tap dev sign-in. Privacy page and terms updated with your approval (anonymous accounts; codes, not links). | — | T-0577, T-0588 |
| 11 Dec 2026 | App: the evidence sheet had a Close button; sheets lacked the VoiceOver escape; missing items were a dead end; the item had no first-appeared date. | C55–C59 | T-0590 |
| 11 Dec 2026 | Explore and item pages (T-0590) and the sound tiles (T-0591) look right on your phone. | — | T-0590, T-0591 |
| 11 Dec 2026 | On the daily, the app's pick-one sheet and drop-target glow named only this run's finds: the thin view's known set was found + `state.lifetimeKnown`, which only endless runs carry, so every daily-collection item showed as ?. | The thin view takes the run-scope collection (`scopeKnownFor`, daily runs only) in `/start`, `GET /move` and `POST /move`, matching the web's knownIds (found + run-scope collection). | T-0617 |

### Waiting for you

- Nothing else needs a decision yet. (ffmpeg installed 11 Dec 2026 for encoding Combine's music; the render script requires it.) The thin Combine routes (move, item, book, tutorial, start ?view=thin) were ungated on 11 Dec 2026 (T-0586): owner-checked as the web's runs are, with a per-move rate limit (20 a second, 300 a minute per owner + IP); test hooks such as x-dev-seed stay dev-only.

### Left for Phase 3 (needs new endpoints or real sign-in)

- Real mobile sign-in, and the verification-email resend (magic-link based today, so the app omits it).
- A thin "active runs" summary for "continue a run" on Play (`/api/combine/runs/active` ships seed and state, which D14 keeps off the client). The Combine screen's resume and the now-playing bar cover it meanwhile.
- The rank lookup for a saved daily Link result (C10).
- The admin entry on Account is Phase 4b; admins see "use the website" until then.

## Sources

- Expo Router: [static rendering](https://docs.expo.dev/router/web/static-rendering/), [server rendering](https://docs.expo.dev/router/web/server-rendering/), [SDK 58 router post](https://expo.dev/blog/expo-router-sdk-58-even-more-native), [v55 post](https://expo.dev/blog/expo-router-v55-more-native-navigation-more-powerful-web), [API routes](https://docs.expo.dev/router/web/api-routes/), [expo-server](https://docs.expo.dev/versions/latest/sdk/server/), [server components (preview)](https://docs.expo.dev/guides/server-components/)
- DOM components: [guide](https://docs.expo.dev/guides/dom-components/), [Expo blog](https://expo.dev/blog/the-magic-of-expo-dom-components)
- Attestation: [`@expo/app-integrity` docs](https://docs.expo.dev/versions/latest/sdk/app-integrity/), [Expo blog](https://expo.dev/blog/expo-app-integrity), [community `expo-app-integrity`](https://www.npmjs.com/package/expo-app-integrity)
- Runtime protection: [freeRASP for React Native](https://www.Github.com/talsec/Free-RASP-ReactNative)
- Hermes isn't protection: [Safeguard](https://safeguard.sh/resources/blog/react-native-hermes-bytecode-is-not-protection), [hermes-decomp (Symbiotic)](https://symbioticsec.ai/blog/we-built-a-decompiler-for-react-native-apps-heres-how-we-tested-it-at-insomnihack), [OWASP M7 overview](https://dev.to/bariskandemir/owasp-mobile-top-10-m7-insufficient-binary-protections-21j7)
- RN hardening guides (vendor blogs, read with care): [Jscrambler](https://blog.jscrambler.com/securing-react-native-applications/), [OneUptime](https://oneuptime.com/blog/post/2026-01-15-react-native-prevent-reverse-engineering/view), [JS bridge hooking](https://www.iqcrafter.com/blog/securing-react-native-apps-against-reverse-engineering)
- Sign-in: [Better Auth anonymous plugin](https://www.better-auth.com/docs/plugins/anonymous), [passkey plugin](https://www.better-auth.com/docs/plugins/passkey), [email OTP plugin](https://www.better-auth.com/docs/plugins/email-otp), [Expo integration](https://www.better-auth.com/docs/integrations/expo), [Apple App Review 4.8 (login services)](https://developer.apple.com/app-store/review/guidelines/#login-services), [Apple private email relay](https://developer.apple.com/help/account/configure-app-capabilities/configure-private-email-relay-service/)
- Payments: [RevenueCat pricing](https://www.revenuecat.com/pricing), [Apple Small Business Program](https://developer.apple.com/app-store/small-business-program/), [Google Play service fees](https://support.google.com/googleplay/android-developer/answer/112622), [Stripe pricing](https://stripe.com/pricing), [US link-out ruling (RevenueCat)](https://www.revenuecat.com/blog/growth/apple-anti-steering-ruling-monetization-strategy), [Apple's proposed link-out rates (AppleInsider)](https://appleinsider.com/articles/26/08/13/apples-latest-commission-rates-for-external-app-store-purchases-havent-satisfied-epic)
- Expo: [pricing](https://expo.dev/pricing), [push FAQ (free, 600/s)](https://docs.expo.dev/push-notifications/faq/), [sending notifications](https://docs.expo.dev/push-notifications/sending-notifications)
- Hardening prices: [Talsec plans](https://www.talsec.app/plans-comparison), [Talsec starter](https://www.talsec.app/starter), [freeRASP vs RASP+](https://docs.talsec.app/freerasp/features-and-pricing-plans/the-key-differences-freerasp-vs.-rasp+), [Jscrambler pricing is quote-based](https://www.scriptmonitoring.com/blog/jscrambler-pricing/), [Turnstile plans](https://developers.cloudflare.com/turnstile/plans), [Cloudflare bots on Pro](https://developers.cloudflare.com/bots/plans/pro), [Bot Management (Enterprise)](https://developers.cloudflare.com/bots/plans/biz-and-ent/)
- AI-era cloning (vendor or opinion): [Jscrambler LLM-resilient protection](https://jscrambler.com/llm-resilient-code-protection/), [make cloning expensive](https://dev.to/rishabh_singh_e8cb1a6d2e9/stop-trying-to-hide-your-code-make-cloning-too-expensive-instead-for-reverse-engineering-46h9), [Anubis proof-of-work](https://en.wikipedia.org/wiki/Anubis_(software))
