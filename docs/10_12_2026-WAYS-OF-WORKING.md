# Ways of working

Conventions for changing the app. They exist so that whatever a player can
see or receive can also be checked by an admin before it goes out. CLAUDE.md
points here. For the pm task workflow (tasks, comments, changelog), see
`pm/ways_of_working.md` instead.

Add a rule here when a review or bug shows that something was missed. Each rule names the tasks that prompted it, so you can read the history.

## The rule: anything a player sees outside the app gets an admin preview

Players see some output somewhere other than the page they were on:
- a link preview in a chat app;
- an email;
- an image in an email;
- text copied to the clipboard.

These are easy to break without noticing, because nobody on the team sees
them during normal use. So when you add or change one, also add or update
its preview in admin. Do it in the same task.

| Surface | Admin page | Where to register it |
| --- | --- | --- |
| Share text or link (a Share or Copy button) | `/admin/share` | A section in `src/app/admin/share/page.tsx`. For Combine result shapes, a preset in `src/app/admin/share/presets.ts`. |
| Link preview (`og:*` metadata, `opengraph-image`, an OG route) | `/admin/share` | A section that builds the preview with the page's own `generateMetadata` / `metadata`, plus its image URL |
| Email | `/admin/email` | `TEST_EMAIL_KINDS`, `TEST_EMAIL_LABELS` and `renderTestEmail` in `src/lib/email/test-emails.ts` |
| Image used in emails (e.g. `/combine/daily-card/[day].png`) | `/admin/share` (Daily card image section) | A section with the image URL |
| Site banner | `/admin/banners` | Already admin-managed |
| Combine theme or daily list | `/admin/combine/themes`, `/admin/combine/daily` | Already admin-managed |
| Pictograms | `/admin/pictograms` | Coverage audit; upload page |

If a new surface fits none of these pages, add a page and link it from the
right group in `src/app/admin/page.tsx`. Don't leave it with no preview at all.

## Sharing

- **Build previews with the real code.** `/admin/share` imports the real pages'
  `generateMetadata` / `metadata` and the real share-text builders
  (`cardSharePayload`, `linkShareText`). Don't copy their output into the
  admin page: a copy drifts from the real thing.
- **Keep share text in a pure function.** If a component builds its share text
  inline, move it into a plain function, as `linkShareText` in
  `packages/core/src/link/share-card.ts` does. Then the admin page and tests can call it.
- **Combine result cards** use one query format, in `packages/core/src/combine/share-card.ts`.
  The Share button, the public `/combine/s` page and the `/combine/og` image
  all read it. When a card gains a new shape, add a preset for it.
- **Old link formats.** We're in beta: when the card format changes, drop the
  old keys rather than keep them working (T-0484 removed chapter-era links).
  Revisit this at launch.
- **Share pages and their images are public, even in stealth mode.** Draw
  them from the query string plus public live data only, such as live items
  from `getLiveSnapshot()`. Never use a session or draft content.

## OG and email images (next/og, satori)

- Satori renders a subset of HTML and CSS. It has no
  `dangerouslySetInnerHTML`, so draw pictograms as
  `<img src={pictogramDataUri(svg, size)}>` from `src/pictograms/static-svg.ts`.
  Item pages' OG images returned a 500 until T-0484 fixed this.
- Every element with more than one child needs `display: "flex"`.
- After changing an image, open it at `/admin/share`. A broken image shows up
  there as a blank preview, where it would otherwise fail silently in chat apps.

## Emails

- New email: render it through a function that the sender and the test page
  share. Then add a test kind in `src/lib/email/test-emails.ts`. A test copy
  must never be able to unsubscribe anyone or sign anyone in, and it must not
  write to `notification_sends`.

## Data and contracts

- **Stored shapes are contracts.** These all get read back later by code you
  aren't looking at:
  - `progress.result` and `combine_runs` rows;
  - localStorage saves (`src/combine/storage.ts`);
  - share-link query strings.

  Before renaming or removing a field in any of them, search for every reader,
  including stats (`src/lib/stats/`), account panels and admin. Then either
  keep reading the old name or migrate the data. (T-0304 and T-0309: the
  age→chapter rename emptied account stats twice.)
- **New `GameState` fields are visible in the browser.** The whole engine state
  ships to the client so the reducer can run optimistically. For every new
  field, decide whether it reveals a daily answer, future RNG or anything the
  UI doesn't show, and say so in the task's approach comment. If it does, it
  stays on the server. (T-0257, T-0261, T-0182.)
- **Writes that skip the normal path must refresh the live snapshot.** This
  covers scripts, `seed.ts` and SQL fixes. Item routes reload the snapshot
  themselves; anything else must call `reloadSnapshot()` (`src/graph/live.ts`)
  or `/api/admin/snapshot/reload`. Otherwise the app serves stale content
  until restart. (T-0160.)
- **Never delete player data as a side effect.** The seed and prune steps must
  not cascade into `combine_discoveries`, `progress` or `combine_runs`, and
  item ids are stable UUIDv5s. Don't mint ids any other way. (T-0365, T-0366,
  T-0367, T-0372: discoveries were nearly lost.)

## API routes

Every new route, before it lands:

- **Content:** return only `status = live` items and filter canary links.
  Admin routes are the exception. (T-0192: canary items leaked through the
  craft picker.)
- **Auth:** admin routes call `requireAdminApi()` (`src/lib/admin.ts`); the
  `/admin` layout only gates the UI. Entitlements are checked on the server.
- **Abuse:** add rate limiting to anything public that writes, or that is
  expensive to compute. Today each route does this itself (see T-0488).
- **Stealth mode:** if a signed-out visitor must reach the route during the
  private beta (link previews, health checks, email assets), add it to
  `STEALTH_PUBLIC_PREFIXES` in `src/middleware.ts`. Otherwise leave it gated.
- **Contract:** add the route to `src/contract/` (request and response
  schemas, auth, limiter) and a test in `src/contract/__tests__/`, in the
  same change. `npm test` fails on a player-facing route with no contract
  entry; `just contract` checks the responses against it. Changing a
  response shape means changing the contract on purpose: the native app
  will rely on it. (T-0498.)

## Registries: when you add X, also update Y

| Adding | Also update |
| --- | --- |
| Analytics event | `src/lib/analytics/events.ts`. Names are permanent once they reach PostHog, so choose carefully. Identify users by Better Auth id only. |
| Notification kind | `NOTIFICATION_KINDS` (`src/lib/notifications/kinds.ts`), its prefs, and a test email (see Emails) |
| Public page | `src/app/sitemap.ts`, `src/app/robots.ts` (AI training crawlers stay blocked), `STEALTH_PUBLIC_PREFIXES` if it should be public in beta, and its metadata and preview on `/admin/share` |
| Combine mode | Per-mode How to play (`src/components/combine/board-parts/howToPlay.tsx`), the tutorial if the UI changes (`src/combine/tutorial.ts`), share presets, stats split (`src/lib/stats/combine.ts`), and the mode picker copy |
| Combine theme | Admin themes page reachability check; daily difficulty is measured on deploy for the active daily theme only |
| `NEXT_PUBLIC_*` variable | `ARG` and `ENV` in the Dockerfile build stage (see CLAUDE.md) |

## Copy

- **Don't hard-code numbers in player-facing copy.** Turn limits, lives,
  reminder times, thresholds and prices should come from the constant that
  controls them. Then a tuning change can't leave the copy wrong. (T-0483:
  stale reminder timing; endless mode text after missions changed.)

## UI

- **Use the shared building blocks.** Use the existing chip, button-row gap
  and tile styles (`.cbchip`, the `.ic` tile, `Pictogram`) instead of
  restyling per screen. (T-0045, T-0053, T-0047.)
- **Check light mode, dark mode and a 375px-wide phone before landing.**
  Watch for text colour on tinted backgrounds, and for anything pushing the
  tray below the fold. (T-0296: invisible text in the picker; T-0235.)
- **Keep the end-to-end hooks working.** The Playwright suite (`e2e/`,
  `just e2e`) finds things by accessible name and by the `data-testid`s
  listed in `e2e/README.md`. Renaming a button's label or dropping a test
  id breaks it, so update the test in the same change. A new player flow
  gets a golden-path test there. (T-0497.)

## Audio

- **Test audio changes in Safari.** Audio must start inside a user gesture
  and resume after switching tabs or reloading. (T-0055, T-0289.)

## Scheduled jobs

- **Jobs take a Postgres advisory lock** and must be safe to run twice. Add a
  manual trigger in `/admin/debug` so a job can be tested without waiting
  for its schedule. **Test cron entrypoints in the real container image**: a
  shell that works locally can be missing there. (T-0127, T-0132.)

## Combine changes

- Bump `ENGINE_VERSION` on any change to scoring or state (see CLAUDE.md).
- The recorded-run fixtures (`src/combine/__tests__/run-fixtures.test.ts`, T-0499) fail on any change to what the reducer produces. If the change was intended, bump `ENGINE_VERSION` and run `npm run fixtures:record` in the same commit. If it wasn't, fix the engine, not the fixtures.
- For endless balance changes, run the career sim before and after, and put
  the numbers in the task:
  `npx tsx src/combine/__tests__/novelty-sim.ts everything 3 25 300`. It plays
  whole careers, with the collection carrying over between runs. It reports
  score, score by turn 100, helpers held and how runs end, grouped by how much
  of the collection the player already has.
- **Write down every playtest.** Record what testers said and the numbers
  from the sim in the endless runbook
  (`docs/runbooks/09_12_2026-COMBINE-ENDLESS-FUN.md`), so later tuning knows
  why the numbers are what they are.
- **Check every way a run can start.** When you change how runs start,
  resume, register with the server or reconcile, test each of these:
  - fresh signed-in;
  - signed-out;
  - reload mid-run;
  - daily;
  - a game already in progress with no server run behind it;
  - an engine-version mismatch (409).

  Then confirm that checkpoints return 200 and that discoveries reach
  `combine_discoveries`. (T-0462: signed-in endless never registered a
  server run, so discoveries never saved. Also T-0174, T-0137, T-0199.)
