# Reviving Link

**Status (2026-12-10):** built on branch `link-revival` (epic T-0469, tasks T-0470 to T-0480): local-midnight dailies stored in `daily_puzzles`, server tally and results (`link_runs` + `progress kind='link'`), the phone UI pass, a leaderboard tab, share page and image (`/link/s`, `/link/og`), a result sheet, account stats, the daily dot and a joint reminder email, analytics, and `/admin/link/daily`. Every public surface (route, nav, sitemap, robots, llms.txt, about, pricing, 404, reminder) follows `LINK_PAUSED` in `src/graph/link-live.ts`; the branch's last commit flips it to `false`. To hold Link back after merging, set it to `true`. **Merge note:** the branch adds migration `0034_link_runs`; if main has gained its own 0034 by then, regenerate this one.

**Earlier status (2026-12-09):** sizing only (T-0451; reuse map and re-size T-0453). **Decided:** Link comes back managed like Combine, as a second daily (A + B). Link (`/link`, the daily "get from A to B one link at a time" puzzle plus free play) has been hidden since 2026-11-06 (T-0107). This runbook replaces the Link half of `06_11_2026-REVIVING-LINK-CRAFT.md`. That doc is still right for Craft, but it is a month stale for Link and wrong in one place (see "Corrections" below).

**Bottom line:**

| Option | What you get | Effort |
| --- | --- | --- |
| **A. Switch it back on** | Link as it was in November: daily + free play, local-only results, copy-to-clipboard share | **~1 day** |
| **B. A proper second daily** | A + local-midnight days, results saved on the server, stats, a Link leaderboard, share cards, analytics, daily dot and reminder | **~4–5 days** on top of A, reusing Combine's daily work (see "What Link can reuse") |
| **UI pass** | Bring Link's phone layout and game affordances up to Combine's (see "UI: what needs updating") | **~2–3 days**, after A, alongside B |
| **C. Daily curation** | Admin page to preview and override upcoming puzzles | **~1 day**, optional, any time after A |

**A + B + the UI pass together: about 7–8 days (6.5–8.5).** A + B alone is about 5 days (4.5–5.5). Down from 6–8 days when I first sized it without counting reuse. When doing both, skip A step 1: B1 replaces the date fix. Most of the daily machinery Combine needed (local-midnight days, leaderboard, share cards, reminders, the "not played" dot) is already built and only needs to learn about a second game. The genuinely new parts are small because Link's rules are simple: checking a finished Link run is a path walk, not an engine replay.

---

## What I checked (2026-12-09, local dev, current KB)

- **The game still works.** With the page's `PAUSED` flag flipped locally (then reverted), `/link` and `/link?mode=free` render and look right on a 390 px phone and at 1280 px. Today's puzzle is #44, bottle → glaze, par 5.
- **The API works end to end.** Walking today's solution through `POST /api/link/move` returns `closer` at every step and `done: true` at the goal. `hint`, `giveup` and `freeplay/start` all respond correctly. `src/graph/link.test.ts` passes (4 tests).
- **Puzzle quality is reasonable** with the generator on today's content. Sample of the next two weeks: flax fibre → molybdenite (par 7), soy sauce → archaea (5), mammals → pasta (5), air separation unit → beer (6), lipids → furnace (5), malt → noodles (5), fish → gloves (6), cow → bamboo (5), egg → kettle (5), felt → oil well (5), soda ash → ink (6), petrol → hat (6), meteorite → table (6), yogurt → pepper plant (6). A few ends are obscure (molybdenite, archaea, air separation unit). That's what option C is for.
- **No database work is needed for A.** Puzzles come from `generatePuzzle` (deterministic per day); a row in `daily_puzzles` overrides it, but none are needed.

## Found while checking: fix before (or regardless of) revival

**The Link API gives away answers for any day, including future ones.** `resolvePuzzle` (`src/graph/link-puzzle.ts:73`) trusts the `date` the client sends, so `POST /api/link/giveup {"date":"2026-12-25"}` returns Christmas's full solution path, and `hint` and `move` will also accept any day. The page is hidden, but the API routes are live in production now, reachable by anyone with a beta session. That breaks the hard rule that daily answers stay on the server.

Fix (≈1–2 h, part of A): accept only an open day. Reuse `isOpenDay` from `packages/core/src/combine/daily-window.ts` once Link uses local-midnight days, or until then accept only `todayKeyUtc()` (and yesterday's, for players finishing across midnight). Add a test that a future date is refused. Worth doing even if Link stays hidden; the cheapest version is to return 404 from the `/api/link/*` routes while `PAUSED` is true.

## Corrections to the November runbook

- **"Historical rows are still there in `progress`" is wrong.** Link never wrote to `progress`. Results only ever lived in the player's `localStorage` (`madeof:daily:<date>`). There is nothing to show in stats on revival.
- **`/account/stats` no longer exists.** Stats live in `src/app/account/StatsPanel.tsx`; the leaderboard is `/leaderboard`, and it's Combine-only.
- **Nav has changed shape.** The header is grouped now (`buildGroups()` in `src/components/common/Header.tsx`, T-0416), and the phone menu (`src/components/common/NavDrawerMenu.tsx`) needs an icon per entry (`NavIconKey` + `ICONS`).
- **The `notFound()` call is behind a flag now:** `const PAUSED = true;` in `src/app/link/page.tsx`.

---

## Option A: switch it back on (~1 day)

1. **Fix the date check** above, with a test. *(1–2 h)*
2. **Route:** set `PAUSED = false` in `src/app/link/page.tsx`. *(minutes)*
3. **Nav:** add `{ href: "/link", label: "Link", key: "link" }` to the "Play" group in `buildGroups()`, after Combine. Add `"link"` to `NavIconKey` and draw a 24×24 stroke icon in `ICONS` (`NavDrawerMenu.tsx`) to match the set; two nodes joined by a line works. Check the desktop tabs still fit at 761–1000 px, since the bar is already full at 1280. *(1–2 h)*
4. **Public surfaces:** put `/link` back in `src/app/sitemap.ts` (daily) and take it out of the `*` disallow in `src/app/robots.ts`; add a Link button to "Or try a mode" in `src/app/not-found.tsx`; restore the Link card in `src/app/about/page.tsx` (the old copy is in the commit that hid it, `eb9731d`); rewrite the "What happened to the Link and Craft modes?" FAQ in `src/app/pricing/page.tsx`; mention Link in `src/app/llms.txt/route.ts`. *(2–3 h, mostly copy)*
5. **Post-game nudge:** `LinkBoard.tsx` still points to `/pricing` with "Like Made Of? See what's free and what's coming". Point it at Combine's daily instead. *(15 min)*
6. **Check on a phone** at 390 px: daily, free play, hint, undo, "Show me the way", the finished state and share. *(1 h)*

Nothing in the beta lock needs changing: `/link` is gated like everything else and opens with it.

**What A leaves out** (these are the B items): the day flips at UTC midnight while Combine's flips at the player's local midnight, so the two dailies change at different times for most players; results are lost on a new device; there's no streak, stats or leaderboard; the share is plain text, and a pasted link previews as the sign-in page during the beta; no analytics.

## What Link can reuse from Combine

| Combine piece | Where | Reuse for Link | Work |
| --- | --- | --- | --- |
| **Local-midnight day window** (T-0436) | `packages/core/src/combine/daily-window.ts`: `localDayKey`, `isOpenDay`, `resolveClientDay`, `msUntilLocalMidnight` | **As is.** It's pure and has no Combine types in the parts Link needs. Move it to `src/lib/daily-window.ts` (leave a re-export) so Link doesn't import from `src/combine`. Also fixes T-0452: the server stops accepting future days. | small |
| **Results table** | `progress` rows (`kind`, `ref`, `result` jsonb) | **As is.** Link writes `kind='link'`, `ref=<day>`, `result={moves, par, hints, gaveUp, durationMs}`. No migration. | none |
| **Leaderboard query** | `src/app/api/combine/daily/leaderboard/route.ts` (`DISTINCT ON (user_id)` over `progress`, joined to handles) | **Same shape**, different keys: `kind='link'`, `ref=<day>`, ranked by moves, then hints, then finish time; gave-up runs excluded. New route `/api/link/daily/leaderboard` (~80 lines) or a `game` param on the existing one. | small |
| **Leaderboard page** | `src/app/leaderboard/DailyLeaderboard.tsx` (day picker, handles, "you" row) | **Generalise:** a Combine/Link switch at the top, with a column config per game (Combine: found/turns/bonus; Link: moves vs par/hints). The day picker and "you" row are shared. | medium |
| **Handles** | `HandlePicker.tsx`, `user.handle` | **As is.** | none |
| **Share page + preview image** (T-0448) | `packages/core/src/combine/share-card.ts`, `/combine/s`, `/combine/og`, middleware allowlist | **Copy the pattern:** `/link/s` + `/link/og` with a Link parser (▲●▼ squares, moves vs par). The page shell, CSS and allowlist approach carry over; `shareText()` in `src/combine/share.ts` gives Link the phone share sheet. | small |
| **"Not played yet" dot** (T-0428) | `src/components/combine/useDailyPending.ts`, `/api/combine/daily/status` | **Extend:** Link's done flag lives in `localStorage` (`madeof:daily:<day>`), and the server status route adds a `link` field. Header puts a dot on Link the same way it does on Combine. | small |
| **Daily reminder email** (T-0430/T-0431) | `src/lib/notifications/*` (timing, prefs, unsubscribe tokens, cron) | **Timing, prefs, tokens and the cron are generic.** Only the email content and the "already played" check are Combine-specific. Recommended: one email covering both dailies, skipping whichever is done. | small |
| **Typed analytics** | `src/lib/analytics/events.ts` + `track()` | **As is.** Add Link events to the union. | small |
| **Stats panel** | `src/app/account/StatsPanel.tsx` | **Pattern only:** add a Link section (played, solved, average over par, streaks) fed by `progress` rows. | small |
| **Admin daily page** | `/admin/combine/daily` | **Layout only.** Its contents (core list, difficulty, solver) don't apply. See option C. | medium |
| **Run machinery** | `combine_runs`, engine replay, `ENGINE_VERSION`, checkpoints | **Don't reuse.** Combine needs this because its state is big and random. A Link run is just the path: the client posts it at the finish and the server walks it with `isLegalMove`. | n/a |

## Option B: make it a proper second daily (~4–5 days on top of A)

Rough order, each piece shippable on its own:

| # | Piece | Reuses | Effort |
| --- | --- | --- | --- |
| B1 | **Local-midnight days.** Lift `daily-window.ts` to `src/lib/`; the client sends `localDayKey()`; `/api/link`, `resolvePuzzle` and the page accept only `isOpenDay` keys. Like Combine, the page picks the day in the browser, so the daily puzzle loads client-side instead of in the server page. | daily-window | 0.5 d |
| B2 | **Save results on the server.** `POST /api/link/daily/finish {day, path, hints, gaveUp, durationMs}`: session required; re-check every step with `isLegalMove`, check it starts at the start and ends at the goal, then write one `progress` row per user per day (first finish wins). Signed-out players keep `localStorage` only, as with Combine. Graph-level tests for the replay first. | `progress` | 0.5–1 d |
| B3 | **Leaderboard.** Link route on the Combine query shape; Combine/Link tabs on `/leaderboard` (decided). | leaderboard route + page, handles | 1–1.5 d |
| B4 | **Stats.** Link section in `StatsPanel.tsx`. | stats panel pattern | 0.5 d |
| B5 | **Share.** `/link/s` + `/link/og`, allowlisted in middleware; switch the copy button to `shareText()`. | T-0448 share pattern | 0.5 d |
| B6 | **Daily dot + reminder.** Extend `useDailyPending` and the daily status route; one reminder email for both dailies (decided): list whichever are still open, skip the send if both are done. | T-0428, T-0430 | 0.5 d |
| B7 | **Analytics.** `link_daily_started / solved / gave_up`, `link_hint_used`, `link_freeplay_started`. | `track()` | 0.25 d |

## UI: what needs updating (checked 2026-12-10)

Driven with Playwright on local dev at 320, 360 and 390 px wide (740 tall): start, mid-game, give-up and the help sheet, compared with Combine.

**Already fine:**

- **Minimum width.** No sideways scrolling at 320, 360 or 390 px; the puzzle bar wraps cleanly. Combine's floor is also 320 px.
- **How to play** uses the shared `HowToPlay` sheet, the same component as Combine.
- **Tap targets** are big enough apart from the two noted below. Chips, Hint, Undo and "Show me the way" are all 40 px or more.

**Needs work:**

| # | Issue | What Combine does | Fix | Effort |
| --- | --- | --- | --- | --- |
| U1 | **The board starts below the fold on phones.** The puzzle bar (mode, start → goal, stats, three buttons, a three-line tip) takes ~480 of 740 px, so you scroll down to play and the stats scroll away after every move. | The board fits the screen; stats sit in a slim top bar; footer is compact on phones. | Phone layout: one-line start → goal and stats in a slim sticky bar; buttons in one row; the tip moves into How to play (and shows on first visit only); `Footer compactOnMobile`. Desktop stays as is. | 0.75–1 d |
| U2 | **No feedback while playing.** The ▲●▼ squares only appear at the end, though How to play says "Watch the squares". A move gives no closer/further signal. | Instant feedback on every action (toasts, tile states). | Show the squares row in the bar, growing with each move; flash the new square. | 0.25–0.5 d |
| U3 | **"Show me the way" gives up at once with no confirmation** and ends the daily. | `ConfirmDialog` before ending a run. | Confirm first ("This ends today's Link"). | 0.1 d |
| U4 | **Failures are silent.** Every fetch in `LinkBoard.tsx` swallows errors (`catch {}` / `if (!res.ok) return`). In testing, "Show me the way" did nothing once the rate limit (30/min on `limiters.daily`) was hit. | Errors surface as toasts. | A small error line or toast, and a retry. | 0.25 d |
| U5 | **The finished state is a text block.** A `<pre>` of share text and "Copy result" (clipboard only), then a nudge to `/pricing`. | `GameOverCard` sheet: result, share sheet, leaderboard, next-daily countdown, play another mode. | Link result sheet built with the same parts: `ResponsiveSheet`, `shareText()` (B5), the Link leaderboard tab (B3), `NextDailyCountdown`, "Play Combine's daily" in place of the pricing nudge. `GameOverCard` itself is tied to Combine's state, so reuse its parts, not the component. | 0.5–0.75 d |
| U6 | **No first-visit help.** Help only opens from the ? button. | Shows how to play on first visit. | Open How to play automatically on the first visit (one `localStorage` flag). | 0.1 d |
| U7 | **Two small tap targets:** the ? button is 36×36 and the "Daily link #44 ▾" mode switch is 25 px tall. | 44 px targets on phones. | Bump both to 44 px. | 0.1 d |
| U8 | **Wrong day for most players.** On 10 December local time the page still showed #44, 9 December's puzzle, because Link rolls over at UTC midnight. | Local midnight (T-0436). | Covered by B1. | (B1) |

Not needed: Combine's step-by-step tutorial lessons. Link is one action (tap a chip), and the shared How to play sheet with a first-visit auto-open (U6) covers it.

## Option C: daily curation (~1 day, optional)

There's no admin page for Link puzzles: `daily_puzzles` rows can only be written by the seed. Add `/admin/link/daily` (modelled on `/admin/combine/daily`): list the next 30 days with start → goal, par and the solution path; let an admin swap a day's pair (writes a `daily_puzzles` row) or regenerate. Pairs out of reach (no path through open nodes) must be rejected on save. Without this, the occasional obscure pair (molybdenite, archaea) goes out as generated.

---

## Decisions

1. **A + B**, managed like Combine. *(Decided 2026-12-09.)*
2. **Local midnight for Link too** (B1), so both dailies flip together. *(Assumed; follows from 1.)*
3. **Leaderboard: tabs on `/leaderboard`**, Combine and Link, sharing the day picker and "you" row (B3). *(Decided 2026-12-10.)*
4. **One reminder email covers both dailies**, listing whichever are still open and skipping the send if both are done (B6). *(Decided 2026-12-10.)*
5. **Link is free**, like the rest of the play modes. The pricing FAQ (A step 4) should say Link is back and free, not paused. *(Decided 2026-12-10.)*
