# End-to-end tests

Playwright golden paths for Made Of (T-0497, runbook `docs/runbooks/10_12_2026-REACT-NATIVE-PORT.md` Phase 1a).

They run on your machine against an app that is already running, so they test the real thing: server, database, auth and browser together. The same suite will be pointed at the Expo web app during the move (`E2E_BASE_URL`), to prove each page matches before its path is switched.

## Running

```bash
just up            # or: just dev
just e2e           # whole suite, desktop and phone
just e2e --project=desktop
just e2e tests/link.spec.ts
just e2e --ui      # Playwright's UI mode
```

`just e2e` installs this folder's packages and Chromium the first time, and reads `DEV_LOGIN_KEY` from `.env.local`. Reports land in `e2e/playwright-report/` (open with `npx playwright show-report` from `e2e/`).

In GitHub, `.github/workflows/live.yml` runs this suite after the contract tests, against a fresh database and `next dev`, with one retry per test. On failure, download the run's `live-reports` artifact (HTML report, traces, `app.log`). `just ci-full` runs the same locally.

Don't run two Playwright runs at once from this folder: they share `test-results/` and wipe each other's traces. Give a second run its own `--output <dir>`.

This folder has its own `package.json` on purpose: the app's container is Alpine, where Playwright's browsers don't run, and the app's dependencies stay untouched.

## What's covered

| Spec | Flows |
| --- | --- |
| `combine-guest` | Endless (combine, score, end run, share text), fast, daily (start, play, reload resumes) |
| `combine-signed-in` | A server run registers; discoveries save and survive a reload; stats agree (T-0462) |
| `link` | Daily solved with hints (moves accepted, result sheet, share), give up, free play picker |
| `explore` | Follow a link, open evidence, item page renders |
| `share` | Play, share, open the shared link, check its OG tags and image |
| `account` | Keep a handle, flip the reminder switch, delete the account |
| `seo` | Item page HTML (title, description, canonical, OG, JSON-LD), OG image, robots.txt, sitemap and llms.txt links resolve |
| `a11y` | axe on the main pages; fails on new critical issues (known ones listed with their task) |

## Screen captures

`just screens` captures nine views at 375, 768 and 1280 px, in light and dark (54 PNGs), into `screens/out/<view>/<width>-<scheme>.png` (gitignored). Nothing is committed or compared (T-0500): the current app stays runnable until the native switch, and in git after it, so capture it when you need it. Point `E2E_BASE_URL` at the Expo web build to capture the same views there and check each screen keeps its composition. Pixel alignment isn't the goal. Use `-g "<test name>"` for one view.

| View | What's on screen |
| --- | --- |
| `home` | Home page, full length |
| `item` | `/i/bread`, full length |
| `link-board`, `link-result` | Free play, bread to sand (par 4), before and after a hint-led solve |
| `combine-board` | Endless, Everything, four things made |
| `combine-journey` | The level and missions sheet from that run |
| `combine-collection` | The collection book after that run |
| `combine-game-over` | The run ended and banked |
| `account` | A fresh account after that run, full length |

Captures repeat run to run because:

- Combine runs start from a fixed seed. `runs/start` honours an `x-dev-seed` header only behind the same four gates as `/api/dev/login` (`src/lib/dev-gate.ts`), and the test waits for the seeded run before moving.
- Link uses free play with a fixed pair instead of today's daily.
- `Math.random` is seeded in the page; the timezone is UTC and the locale `en-US`.
- The mouse is parked and focus cleared before each shot, so no hover tooltips.
- Masked: the home hero chain (it animates on timers), today's Link line on home, and the account's address and join date.
- The Next.js dev-tools badge is hidden (`screens/screenshot.css`).
- Known: the first game over shows the tutorial nudge under the card's scrim (T-0520), and the captures show it.

The account is `screens-baseline@example.test`, emptied at the start and deleted at the end.

## How the tests find things

- **Accessible names first.** Buttons and dialogs are found by role and label (`getByRole`), which also keeps the app honest for screen readers. React Native's `accessibilityLabel` renders as `aria-label` on web, so these carry over to the Expo app.
- **`data-testid` where there's no stable name**: board cells (`combine-cell-N`), tray slots (`combine-tray-N`), held tiles in the hold tray (`combine-hold-N`), the score (`combine-score`), the More menu (`combine-more`), the mode picker confirm (`combine-mode-confirm`) and Bowtie chips (`bowtie-chip-<code>`). React Native's `testID` renders as `data-testid` on web. Keep these ids when rebuilding a screen.
- **No app internals.** Combine moves are made the way a screen-reader user would: pick up a tray tile, find a cell labelled "Placing here makes …", drop it there. Link is solved with the in-game hint. The tests never see recipes or answers.

## Test accounts

Signed-in tests create throwaway users on `example.test` through `POST /api/dev/login` (dev only) and delete them through the app's own delete-account API afterwards. Set `E2E_KEEP_USERS=1` to keep them for debugging, then delete them from `/admin` or by signing in as them and using Delete account.

## Writing a new test

- Drive the UI like a player; assert on what a player or crawler sees, or on the public API the page uses.
- `Locator.isVisible()` does not wait, whatever timeout you pass. Use `appears(locator, ms)` from `helpers/combine.ts` for "show up within a moment".
- Add a `data-testid` only when there is no stable accessible name, and list it above.
