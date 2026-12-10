# Local-midnight dailies

**Status (2026-12-09):** built and checked locally, not deployed (T-0437 → T-0441). Epic **T-0436**. Decided with the user on 2026-12-09: each player's daily runs from their own local midnight to the next one, the way Wordle and the NYT games work, instead of every player switching at UTC midnight. Decisions below are the recommendations this work is built on; flag any you want changed.

**Why:**

- **Fairness.** Everyone gets one whole calendar day. Today a player in New Zealand or Hawaii sees the daily switch in the middle of their day.
- **Simple reminders.** The daily reminder can go out at 10:00 local, which always leaves 14 h of the daily. With UTC rollover, 10:00 in Sydney (summer) falls 1 h before the switch.

---

## How it works

A daily is still identified by a date key, `YYYY-MM-DD`, and every player gets the same puzzle for the same key: same seed, same core list, same bonus row. What changes is **which key is "today"**: it's the player's local date, not the UTC date.

At any instant two or three keys are "today" somewhere. Real time zones run from UTC−12 to UTC+14, so key `D`:

- **opens** at local midnight in UTC+14, which is `D−1 10:00 UTC`;
- **closes** at local midnight in UTC−12, which is `D+1 12:00 UTC`.

That is about 50 h. The set of keys open right now is `[utcDate(now − 12 h), utcDate(now + 14 h)]`, worked out in one tested module, `packages/core/src/combine/daily-window.ts`. Every server check goes through it.

| Who | How "today" is picked |
| --- | --- |
| Browser | `localDayKey()`: the device's own date. |
| Server, handling a player's request | The key the client sends, accepted only if it's open right now. Missing → the UTC date, which is always open. |
| Server, on its own (reminder cron) | The date in the player's saved time zone (`user.timezone`, synced from the browser). No zone → UTC. |
| Server, schedule and admin | "Live" = any open key. A key is past only once it has closed everywhere. |

---

## What changes

| Area | Before | After | Where |
| --- | --- | --- | --- |
| Day helpers | `todayKey()` = UTC date | `utcDayKey()` (renamed, so every caller was reviewed), `localDayKey()`, `dayKeyInZone()`, open-window helpers | `src/combine/rng.ts`, `packages/core/src/combine/daily-window.ts` |
| Starting a daily | Server accepted **any** well-formed key, including future days | Key must be open right now, else 400 | `src/app/api/combine/runs/start/route.ts` |
| Page data | Today's (UTC) payload only | Payloads for every open key; the browser picks its own | `CombinePageBody.tsx`, `CombineBoard.tsx` |
| Abandoned-daily prompt | `dailyKey < UTC today` | `dailyKey <` the client's local key (checked open) | `runs/stale-daily`, `runs/[id]/finalize-stale`, `CombineBoard.tsx` |
| Countdown | To UTC midnight | To local midnight | `NextDailyCountdown.tsx` |
| Leaderboard page | 7 UTC days | 7 days ending at the viewer's local day | `src/app/leaderboard/` |
| Schedule | Fill from UTC today; today frozen | Fill from the earliest open key; every open key frozen | `src/combine/daily-schedule-db.ts` |
| Admin daily | Today = UTC | Today = the admin's local key; edit/reset allowed on any open key | `src/app/admin/combine/daily/`, `src/app/api/admin/combine/daily/`, `runs/restart-daily-for-me` |
| Daily card image | 404 after UTC today | 404 after the latest open key | `src/app/combine/daily-card/[day]/route.tsx` |
| In-app dot | UTC key | Local key | `useDailyPending.ts` |
| Reminder email | Habit-based time, UTC-day rules | **10:00 local** (sent 10:00–12:59), for the player's local key | `src/lib/notifications/timing.ts`, `daily-reminder.ts` |

---

## Decisions

| # | Decision | Options | Recommendation |
| --- | --- | --- | --- |
| L1 | Window bounds | Real zones (UTC−12 to +14) · narrower | **UTC−12 to +14.** Narrower would lock out real players (Kiribati is +14). |
| L2 | Trust the client's key? | Server picks · client picks, server checks | **Client picks, server checks it's open.** The server can't know the device's zone. Changing the device clock can at most move a player to another open key, and they still get one run per key. |
| L3 | Answers known earlier | Accept · shorten the window | **Accept.** UTC+14 players see each daily up to 26 h before UTC−12 players. The core list is already shown before play, and answers leak within a day under UTC rollover anyway. The leaderboard ranks on turns, so knowing the list early helps no more than it does today. |
| L4 | Leaderboard "final" | Live until close · freeze at UTC midnight | **Live until the key closes** (`D+1 12:00 UTC`). Nothing currently treats a day as final; revisit if prizes or streak rewards ever depend on it. |
| L5 | Link puzzle (`/link`) | Move too · leave on UTC | **Leave on UTC for now.** It's a separate mode with its own key (`todayKeyUtc`). Follow-up task T-0442 if wanted. |
| L6 | Reminder send time | 10:00 local · habit-based | **10:00 local, sent within 10:00–12:59** so one missed cron run still sends. Replaces the habit, quiet-hours and age rules (D3 in the notifications runbook). |
| L7 | Players with no saved zone | UTC · skip | **UTC.** The browser syncs a zone on the next signed-in visit. |
| L8 | Switchover | Any time · a chosen hour | **Deploy between 20:00 and 23:59 Perth (12:00–15:59 UTC).** Every current player is in Perth (AWST, UTC+8, no daylight saving). From 08:00 to 23:59 Perth the local date already equals the UTC date, so at deploy nobody's daily changes and mid-run games carry on. The 20:00 start also keeps any non-Perth player in the Americas from being moved back to a day they already played. Deploying between 00:00 and 07:59 Perth moves Perth players onto the next daily at deploy time; an unfinished run then gets the existing "save or discard yesterday's daily" prompt, so nothing is lost either way. |
| L9 | Page left open past midnight | Refresh · stale until reload | **Refresh the page data once** when the local key has no payload in the page, so a long-open tab picks up the new daily. |

---

## Tasks

| Task | What | Status |
| --- | --- | --- |
| T-0437 | Day-window module with tests; rename `todayKey` → `utcDayKey` | Done |
| T-0438 | Server: validate keys on start; stale-daily and finalize-stale take the client key; daily card; schedule and admin use open keys | Done |
| T-0439 | Client: page ships every open payload; board, dot, countdown and leaderboard use the local key | Done |
| T-0440 | Reminder at 10:00 local per player key; simplify timing; update the notifications runbook | Done |
| T-0441 | Check: tests, typecheck, lint, browser run with faked zones | Done |
| T-0442 | (Follow-up, not started) Move `/link` to local days too (L5) | Not started |

---

## Effect on current players (all in Perth)

- **The daily switches at midnight Perth time instead of 08:00.** That is the only change they will notice: the new daily appears 8 h earlier than before.
- **Day keys don't change.** From 08:00 to 23:59 Perth the local date is the UTC date, so saved runs, finished results, leaderboards and collections keep the same keys. No data is rewritten.
- **Only the 00:00–07:59 Perth slice moves.** A player at 02:00 used to be on the previous day's daily; now they're on the new one. If they leave a run unfinished across midnight, the existing "save or discard yesterday's daily" prompt appears at midnight instead of 08:00.

## Rollout

1. Merge and deploy **between 20:00 and 23:59 Perth** (12:00–15:59 UTC, L8). No migration and no env changes.
2. After deploy: open `/combine` and check the daily matches your local date. The countdown should end at your local midnight.
3. Check `/admin/combine/daily`: the schedule should mark two or three days as live.
4. Reminder emails (when enabled): `POST /api/internal/notifications/daily-reminder?dryRun=1` around 10:00 in a test account's zone should show it due.
