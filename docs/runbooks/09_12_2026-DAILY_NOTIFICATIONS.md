# Daily reminder notifications

**Status (2026-12-09):** in-app dot, Account → Notifications, daily-card image, email and sender are built (T-0427 → T-0432). Not live: email sending is off until the rollout steps below are done. Web push (T-0433) waits on the PWA work; the opt-in switch (T-0434) is a pre-launch step. Epic **T-0426**. All decisions below were agreed on 2026-12-09.
**Goal:** bring players back to the Combine daily on days they would otherwise miss it, without nagging the ones who play anyway.

The first notification is a **daily reminder**, sent only to players who haven't touched today's daily. It ships in three channels, in order: an in-app dot, email, then web push.

---

## What existed before this work

| Piece | State | Where |
| --- | --- | --- |
| Daily rollover | Every UTC midnight at the time (now each player's local midnight, T-0436). New daily is a clock event, not a content event. | `packages/core/src/combine/daily-window.ts` |
| Schedule fill | Railway cron hits an internal route with `x-cron-secret`, idempotent. Pattern to copy. | `src/app/api/internal/combine-dailies/extend/route.ts` |
| Deep link into the daily | **Missing.** `?m=` only honours `fast` and `tutorial`. `startDaily()` already handles resume, done and fresh-start. | `src/components/combine/CombinePageBody.tsx`, `CombineBoard.tsx` (`startDaily`) |
| "Played today?" | Client: `loadDailyDone(day)` (localStorage). Server: a `combine_runs` row with `daily_key = today`. | `CombineBoard.tsx`, `combine_runs` |
| Play habit | `combine_runs.started_at` is stamped when the player taps Start on a daily (T-0247). | `src/db/schema.ts` |
| Items to find | Core list and bonus row are already shown on the Start sheet before the clock starts, and are sent to the browser in the page data. They are targets, not the answer path. | Start-daily sheet in `CombineBoard.tsx` |
| Email | Resend, used only for magic links. `RESEND_API_KEY`, `RESEND_FROM`. | `src/lib/auth.ts` |
| Push | **None.** No service worker or manifest. | `docs/03_11_2026-PWA.md` |
| Preferences | **None.** `user` has only `hasSeenCombineTutorial`. | `src/db/schema.ts` |
| PNG rendering | `next/og` `ImageResponse` already used for share cards. | `src/app/combine/og/route.tsx` |

---

## Design

### Who gets a reminder, and when

For each eligible player, once per daily. Dailies roll over at each player's local midnight (T-0436, `docs/runbooks/09_12_2026-LOCAL_MIDNIGHT_DAILIES.md`), so "today" is the date in the player's saved time zone.

1. **Skip** if they already have a `combine_runs` row for their day's `daily_key`, or a finished `progress` row with `result.daily` = their day (started counts as played).
2. **Send at 10:00 local** (changed from the habit-based time in T-0440). The hourly cron sends any time from **10:00 to 12:59**, so one missed cron run doesn't lose the day. At 10:00 there are always 14 h of the daily left.
3. **Never send twice** for the same `(user, kind, day_key)`: a unique row in `notification_sends` is written before the send.

**Link (T-0477).** One email covers both dailies, with a box for each one the player hasn't opened. Link counts as opened once there's a `link_runs` row (any move or hint) or a `progress` row with `kind='link'` and `ref` = their day. The Link box names the day's start and goal and par (never the route) and links to `/link?src=email`. While `LINK_PAUSED` (`src/graph/link-live.ts`) is set, Link is left out entirely. The run still goes ahead if only one of the two dailies exists.

Players who have already opened the daily by 10:00 never see an email. Players with no stored timezone are treated as UTC until their browser syncs one.

Code: rules in `src/lib/notifications/timing.ts` (tested in `timing.test.ts`); the run in `src/lib/notifications/daily-reminder.ts`; the cron entry point `POST /api/internal/notifications/daily-reminder`.

### Email

- **Subject:** generic, no item names: "Today's daily is waiting · N hours left". Template: `src/lib/notifications/daily-email.ts`.
- **Body:** one PNG of the day's core grid and bonus row (tier-coloured tiles, ink borders), linking to `/combine?m=daily&src=email`. One line of copy, one button, unsubscribe link.
- **PNG, not SVG.** Gmail and most other email clients drop SVG. Rendered with `next/og` at `/combine/daily-card/<day>.png` (`src/app/combine/daily-card/[day]/route.tsx`), cached by Cloudflare. **Any day after `todayKey()` returns 404**, so future dailies can't be fetched early by guessing the URL. Pictogram classes are baked into attributes by `src/pictograms/static-svg.ts`.
- **Unsubscribe:** HMAC-signed link (`src/lib/notifications/token.ts`) to `/notifications/unsubscribe`, a confirm page whose button POSTs; plus `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers pointing at `POST /api/notifications/unsubscribe` (Gmail and Yahoo expect these for bulk senders). Nothing unsubscribes on GET, so link scanners can't.
- **No open-tracking pixel.** Measure clicks through `src=email` on the deep link instead, via `track()`.

### In-app

A dot while `loadDailyDone(todayKey())` is false: on the Combine nav link, the phone menu button and its Combine row, and the in-game mode button (when not already in the daily); the Daily tile in the mode picker says "Not played today". Client-only (`src/components/combine/useDailyPending.ts`), works for anonymous players, no settings needed. It clears the moment the daily is finished (`DAILY_DONE_EVENT`). Link has the same dot (`src/components/link/useLinkDailyPending.ts`, both built by `createDailyPendingHook`), shown only while Link is in the nav; it clears on `LINK_DONE_EVENT` or when `/api/link/daily/status` has a result.

### Push (later)

Same timing logic as email, delivered through a service worker. Works for anonymous sessions too. Blocked on the PWA work. On iOS it works only once the site is installed to the home screen (iOS 16.4+).

### Data

```
notification_prefs   (user_id, kind, channel, enabled, updated_at)   pk (user_id, kind, channel)
notification_sends   (id, user_id, kind, channel, day_key, status, error, created_at)
                     unique (user_id, kind, day_key, channel); status pending → sent | logged | failed
user.timezone        text, IANA name from Intl.DateTimeFormat().resolvedOptions().timeZone,
                     synced by TimezoneSync in the header (POST /api/account/timezone)
push_subscriptions   (later, with T-0433)
```

Migration `drizzle/0033_notifications.sql`. `kind` starts as `daily_reminder`; `channel` is `email` (push comes with T-0433). There is no row for the in-app dot. A missing `notification_prefs` row means "use the default" (D1); every toggle in Account stores an explicit row. Failed sends are not retried: a missed reminder beats a double one.

---

## Decisions

All agreed as recommended on 2026-12-09.

| # | Decision | Options | Recommendation |
| --- | --- | --- | --- |
| D1 | Default consent for email | Opt-out for everyone · opt-out for testers only · opt-in | **Opt-out while testing, but only for existing testers (or behind a flag); switch new sign-ups to opt-in before public launch (T-0434).** Built as: no stored choice = on while `DAILY_REMINDER_DEFAULT_ON` is unset; the sender only reaches admins until `DAILY_REMINDER_AUDIENCE=all`. A daily reminder counts as marketing email: the UK, EU and Australia generally require consent; US law requires a working unsubscribe. One-click unsubscribe from day one either way. |
| D2 | Inbox or settings? | Notification inbox in Account · settings section only | **Settings only.** An inbox of "new daily" notices would repeat the same line every day. Add an inbox when there are event-driven notifications (knocked off the leaderboard, streak ending, new theme). |
| D3 | Timing rule | Fixed hour · rollover + N h · habit-based | **Changed 2026-12-09 (T-0440): 10:00 local, sent 10:00–12:59.** Possible once dailies moved to local midnight (T-0436). Simpler to explain and test; the cost is that evening players get a morning email on days they would have played anyway. Original pick was habit + 2 h with quiet hours. |
| D4 | Who counts as "played"? | Finished only · started | **Started.** Someone mid-run shouldn't get a "come play" email. A "4 of 7 found, 6 h left" progress variant can come later if data says it's worth it. |
| D5 | Sender address | Same as login mail · separate address · separate subdomain | **Decided: separate address on the same domain, `Made Of <notifications@madeof.app>`.** `madeof.app` is already verified in Resend (it sends `login@madeof.app`), so no new DNS. Trade-off: spam reports on reminders count against the same domain as magic links. Revisit before `DAILY_REMINDER_AUDIENCE=all` reaches public players: move to a subdomain (e.g. `notifications@mail.madeof.app`, needs SPF/DKIM/DMARC in Cloudflare and Resend). |
| D6 | Resend plan | Stay on free · upgrade | **Stay on free until volume needs it, then ask.** The free tier is roughly 100 emails a day and 3,000 a month (check current pricing); a daily send outgrows it at around 100 opted-in players. Upgrading is a paid-service change (CLAUDE.md). |
| D7 | Channel order | Email first · push first · in-app first | **In-app → email → push.** In-app needs no backend. Email reaches signed-in players now. Push waits for the service worker. |
| D8 | Anonymous players | Skip · in-app and push only | **In-app and push only.** Email needs an account. |
| D9 | Eligibility for email | Any account · verified email only | **Verified email only** (`user.emailVerified`). |
| D10 | Kill switch | None · env flag | **`DAILY_REMINDER_EMAIL_ENABLED`**: the sender only sends when it is `1`; anything else is a dry run. Same style as `COMBINE_DAILY_ENABLED`. |
| D11 | Deep-link param | `?mode=daily` · `?m=daily` | **`?m=daily`**, matching `?m=fast` and `?m=tutorial`. Add `&src=email|push|inapp` for attribution. |

Guardrails that aren't up for decision:
- The email, image and subject never include the recipe path (daily answers stay on the server). The items to find are fine; the Start sheet already shows them.
- Identify by Better Auth user id only in analytics. No email addresses in PostHog.
- No child profiles; nothing here applies to them.

---

## Tasks

| Task | What | Priority | Depends on |
| --- | --- | --- | --- |
| T-0426 | Epic | P2 | |
| T-0427 | `?m=daily` deep link + `src` attribution | P1 | |
| T-0428 | In-app "daily not played" dot | P2 | T-0427 |
| T-0429 | `notification_prefs` + `user.timezone` + Account → Notifications | P1 | |
| T-0430 | Daily-card PNG route (`/combine/daily-card/<day>.png`) | P2 | |
| T-0431 | Reminder email template + one-click unsubscribe | P2 | T-0429, T-0430 |
| T-0432 | Reminder sender cron + `notification_sends` | P2 | T-0429, T-0431 |
| T-0433 | Web push channel | P3 | T-0432, PWA |
| T-0434 | Switch email reminders to opt-in before public launch | P1 | T-0431 |

T-0427 → T-0432 are done. T-0433 waits on the PWA work. T-0434 is below under "Before public launch".

---

## Rollout

### Before the first send

1. Deploy. Predeploy applies migration `0033` (new tables and `user.timezone`).
2. Set env vars on Railway `made-of` / production:
   - `RESEND_FROM_DAILY` — `Made Of <notifications@madeof.app>` (D5; `madeof.app` is already verified in Resend)
   - `NOTIFICATION_UNSUBSCRIBE_SECRET` — `openssl rand -hex 32`. Signs unsubscribe links. **Never rotate it** once emails have gone out, or old unsubscribe links stop working. Without it the sender refuses to send.
   - `DAILY_REMINDER_EMAIL_ENABLED` — leave unset for now (dry runs only).
   - `DAILY_REMINDER_AUDIENCE` — leave unset (admins only).
   - `EMAIL_ASSET_BASE` — only if images should load from a different origin than `NEXT_PUBLIC_SITE_URL`.
   - `CRON_SECRET` already exists; reuse it.
3. Add a Railway cron service that runs **hourly** (`0 * * * *`) and `POST`s to `/api/internal/notifications/daily-reminder` with `x-cron-secret`, copying the existing combine-dailies cron.
4. Check a dry run: `POST /api/internal/notifications/daily-reminder?dryRun=1` returns `candidates`, `due` and `notDue` (counts by skip reason) without sending.

### First send (testers)

1. Set `DAILY_REMINDER_EMAIL_ENABLED=1` (audience is still admins only).
2. Check the next hourly run in Railway logs (`[notifications/daily-reminder]` line): candidates, due, not due by reason, sent, failed. Failures also land in `notification_sends.error`.
3. Check one received email: image loads, link opens the daily Start sheet, one-click unsubscribe works and flips the Account toggle.
4. Widen to all testers: `DAILY_REMINDER_AUDIENCE=all`.

### Before public launch (T-0434)

1. Store an explicit `notification_prefs` row for every existing player who hasn't chosen, so their current setting is kept:
   `insert into notification_prefs (user_id, kind, channel, enabled) select id, 'daily_reminder', 'email', true from "user" on conflict do nothing;`
2. Set `DAILY_REMINDER_DEFAULT_ON=0`, so new sign-ups start with reminders off.
3. Offer the choice at sign-up or on first daily finish (not built yet).

### Checking it's working

- `notification_sends` rows per day (or PostHog `notification_sent`) vs. `combine_daily_deeplink` with `src=email`.
- Unsubscribe rate. If it rises above a few percent, revisit D3 timing before anything else.
- Resend dashboard: bounces and spam complaints. Pause (D10) if complaints appear.

### Stopping it

- **Everyone:** set `DAILY_REMINDER_EMAIL_ENABLED=0`. No code change; Railway restarts the service with the new value and the next cron run sends nothing.
- **One player:** turn the toggle off in Account → Notifications, or set `notification_prefs.enabled = false` for that user directly.
