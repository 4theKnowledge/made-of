# Daily reminder notifications

**Status (2026-12-09):** planned, nothing built. Epic **T-0426**; subtasks T-0427 → T-0434 (table below).
**Goal:** bring players back to the Combine daily on days they would otherwise miss it, without nagging the ones who play anyway.

The first notification is a **daily reminder**, sent only to players who haven't touched today's daily. It ships in three channels, in order: an in-app dot, email, then web push.

---

## What exists today

| Piece | State | Where |
| --- | --- | --- |
| Daily rollover | Every UTC midnight. New daily is a clock event, not a content event. | `todayKey()` in `src/combine/rng.ts` |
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

For each eligible player, once per daily:

1. **Skip** if they already have a `combine_runs` row for today's `daily_key` (started counts as played).
2. **Send time** = their usual daily start time (median local time of `combine_runs.started_at`, mode `daily`, last ~14 dailies) **+ 2 h**. With fewer than 3 data points, default to **18:00 local**.
3. **Skip** if the send time falls in **quiet hours (22:00–08:00 local)** or leaves **less than 2 h** before the UTC rollover. Skipping a day is fine; nagging at 3am is not.
4. **Never send twice** for the same `(user, kind, day_key)`: a unique row in `notification_sends` is written before the send.

Players who play at their usual time never see an email; only a missed day triggers one.

### Email

- **Subject:** generic, no item names. For example "Today's daily is waiting" or "6 hours left on today's daily".
- **Body:** one PNG of the day's core grid and bonus row (tier-coloured tiles, ink borders), linking to `/combine?m=daily&src=email`. One line of copy, one button, unsubscribe link.
- **PNG, not SVG.** Gmail and most other email clients drop SVG. Render with `next/og` at `/combine/daily-card/<day>.png`, cached by Cloudflare. **Return 404 for any day after `todayKey()`**, so future dailies can't be fetched early by guessing the URL.
- **Unsubscribe:** signed one-click token link in the body, plus `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers (Gmail and Yahoo expect these for bulk senders).
- **No open-tracking pixel.** Measure clicks through `src=email` on the deep link instead, via `track()`.

### In-app

A dot on the Combine nav entry and the daily tile while `loadDailyDone(todayKey())` is false. Client-only, works for anonymous players, no settings needed.

### Push (later)

Same timing logic as email, delivered through a service worker. Works for anonymous sessions too. Blocked on the PWA work. On iOS it works only once the site is installed to the home screen (iOS 16.4+).

### Data

```
notification_prefs   (user_id, kind, channel, enabled, updated_at)   pk (user_id, kind, channel)
notification_sends   (user_id, kind, day_key, channel, sent_at)       unique (user_id, kind, day_key, channel)
user.timezone        text, IANA name from Intl.DateTimeFormat().resolvedOptions().timeZone
push_subscriptions   (later, with T-0433)
```

`kind` starts as `daily_reminder`; `channel` is `email` or `push`. There is no row for the in-app dot.

---

## Decisions

Each has a recommendation. **Bold** = needs your sign-off before the dependent task starts.

| # | Decision | Options | Recommendation |
| --- | --- | --- | --- |
| **D1** | **Default consent for email** | Opt-out for everyone · opt-out for testers only · opt-in | **Opt-out while testing, but only for existing testers (or behind a flag); switch new sign-ups to opt-in before public launch (T-0434).** A daily reminder counts as marketing email: the UK, EU and Australia generally require consent; US law requires a working unsubscribe. One-click unsubscribe from day one either way. |
| D2 | Inbox or settings? | Notification inbox in Account · settings section only | **Settings only.** An inbox of "new daily" notices would repeat the same line every day. Add an inbox when there are event-driven notifications (knocked off the leaderboard, streak ending, new theme). |
| D3 | Timing rule | Fixed hour · rollover + N h · habit-based | **Habit + 2 h, default 18:00 local, quiet hours 22:00–08:00, at least 2 h left in the UTC daily.** Skip the day if the rules conflict. |
| D4 | Who counts as "played"? | Finished only · started | **Started.** Someone mid-run shouldn't get a "come play" email. A "4 of 7 found, 6 h left" progress variant can come later if data says it's worth it. |
| D5 | Sender address | Same as login mail · separate address · separate subdomain | **Separate subdomain** (e.g. `daily@mail.madeof.app`) so spam reports on reminders can't hurt magic-link deliverability. Needs DNS (SPF, DKIM, DMARC) in Cloudflare and Resend. |
| **D6** | **Resend plan** | Stay on free · upgrade | **Stay on free until volume needs it, then ask.** The free tier is roughly 100 emails a day and 3,000 a month (check current pricing); a daily send outgrows it at around 100 opted-in players. Upgrading is a paid-service change (CLAUDE.md). |
| D7 | Channel order | Email first · push first · in-app first | **In-app → email → push.** In-app needs no backend. Email reaches signed-in players now. Push waits for the service worker. |
| D8 | Anonymous players | Skip · in-app and push only | **In-app and push only.** Email needs an account. |
| D9 | Eligibility for email | Any account · verified email only | **Verified email only** (`user.emailVerified`). |
| D10 | Kill switch | None · env flag | **`DAILY_REMINDER_EMAIL_ENABLED=0`** stops the sender with no code change, in the same style as `COMBINE_DAILY_ENABLED`. |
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

Suggested order: T-0427 and T-0428 (small, useful on their own), then T-0429 and T-0430 in parallel, then T-0431 and T-0432.

---

## Rollout

### Before the first send

1. Confirm D1 and D6.
2. Set up the sending subdomain (D5): add the Resend DNS records in Cloudflare and wait for Resend to verify them.
3. Set env vars on Railway `made-of` / production:
   - `RESEND_FROM_DAILY` — e.g. `Made Of <daily@mail.madeof.app>`
   - `NOTIFICATION_UNSUBSCRIBE_SECRET` — random 32+ bytes, signs unsubscribe tokens
   - `DAILY_REMINDER_EMAIL_ENABLED=0` — start disabled
   - `CRON_SECRET` already exists; reuse it.
4. Add a Railway cron service that `POST`s hourly to `/api/internal/notifications/daily-reminder` with `x-cron-secret`, copying the existing combine-dailies cron.

### First send (testers)

1. Turn reminders on for admins only, then set `DAILY_REMINDER_EMAIL_ENABLED=1`.
2. Check the next hourly run in Railway logs: eligible, skipped (and why), sent.
3. Check one received email: image loads, link opens the daily Start sheet, one-click unsubscribe works and flips the Account toggle.
4. Widen to all testers.

### Checking it's working

- `notification_sends` rows per day vs. players who opened the daily with `src=email` (PostHog).
- Unsubscribe rate. If it rises above a few percent, revisit D3 timing before anything else.
- Resend dashboard: bounces and spam complaints. Pause (D10) if complaints appear.

### Stopping it

- **Everyone:** set `DAILY_REMINDER_EMAIL_ENABLED=0`. No code change; Railway restarts the service with the new value and the next cron run sends nothing.
- **One player:** turn the toggle off in Account → Notifications, or set `notification_prefs.enabled = false` for that user directly.
