# Combine: the weekly game and weekly goals

Status: deferred (13 Dec 2026, T-0726). Planned, not started. Nothing here is built yet; open questions are in section 7.

## What it is

Two features that give endless players a reason to come back each week:

1. **The weekly game.** Every player gets the same endless game for a week: the same seed, the same theme, missions and challenges as normal. It has its own leaderboard, ranked on score. Endless games stay as they are.
2. **Weekly goals.** Three goals that span games, the same for everyone that week, e.g. "Beat 3 challenges", "Reach level 10 twice", "Find 25 new things". They count across any endless game, the weekly game included.

App only, like every new game feature (the web's game is frozen, T-0727). The web shows neither.

## Principles

- **Fair.** The weekly game must deal the same to everyone who plays the same moves. So it can't read the player's collection (the reachability dealer and dealer temperature depend on it), and it allows no head start.
- **The server keeps the seed**, as for the daily (hard rule: answers stay on the server). Device prediction works unchanged: the phone gets the blinded state and the kit, never the seed.
- **Goals never add points.** Combine is a high-score game; a score has to mean the same thing whoever earned it. Goal rewards are recognition (a badge on the week, a streak of weeks), not score.
- **No "boss" language** anywhere, as with challenges.

## 1. The weekly game

### Week key and seed

- `weekKey`: the ISO week, `2026-W51`, rolling over on Monday 00:00 in the same time zone rule as the daily's day key (`dayKeyInZone`, `packages/core/src/combine/daily-window.ts`). One module, `packages/core/src/combine/weekly-window.ts`, with tests for the year boundary (W52/W53 into W01).
- Seed: `weeklySeed(weekKey)`, beside `dailySeed` in `mintSeed` (`src/combine/server-engine.ts`), salted differently so a week's seed is never a day's.
- Theme: Everything by default; admins can set another per week (section 5).

### Run model

- The weekly game is an **endless run with a week key**, not a fourth mode: `mode: "endless"`, plus `week: "2026-W51"` on the run's initial state. Missions, challenges, rewards and Redraw all work as in endless.
- `week` is recorded and never read by the reducer for play. That makes it **additive**: raise `ENGINE_REVISION`, make it optional, and add a test that a run replays identically with it stripped (CLAUDE.md, engine rules).
- `newServerGame` with a week: seed from `weeklySeed`, **an empty collection** (as a first-time player sees it), no `startLevel`. Discoveries made in it still bank to the player's `endless` collection after the move; only the deal ignores the collection.
- `progress` rows: `result.week = <weekKey>`, written by `progress-writer.ts`, like `result.daily`.

### Attempts

Recommended: **one ranked game per week**, then unlimited practice. The first weekly game a player finishes is the ranked one; later games on that week's seed are marked `result.practice = true` and never ranked. This matches the daily and stops anyone from learning the seed and replaying it until it's perfect. (Open question 1.)

### Leaderboard

- `src/api/combine/weekly/leaderboard.ts`, following `src/api/combine/daily/leaderboard.ts`: `progress` with `kind='combine'`, `result.week = $week`, not practice, signed-in users only (anonymous accounts bank but aren't listed, as for the daily).
- Ranked by score, then fewest turns, then earliest finish.
- Contract schemas in `packages/contract/src/combine-weekly.ts`; contract tests for: the ranked game, practice excluded, last week's games excluded.
- An index on `progress ((result->>'week'))` where `kind='combine'`, if `EXPLAIN` shows the scan is slow.

## 2. Weekly goals

### What a goal is

A goal is a counter over the week's endless games. Each game's result reports its counts; the goal sums them. Candidate goal kinds, all read from a finished game's `result`:

| Kind | Counts | Needs in `result` |
| --- | --- | --- |
| `challenges` | challenges beaten | `challengesBeaten` (new) |
| `level` | games reaching level N | `chapter` (exists) |
| `fresh` | new things found | `newFinds` (new) |
| `missions` | missions completed | `missionsDone` (new) |
| `streak` | a mission streak of N | `bestStreak` (new) |
| `score` | games scoring over N | `score` (exists) |

The new counts are recorded by the engine as it plays, in state fields the reducer never reads for play (additive, `ENGINE_REVISION`), and copied into `result` by `progress-writer.ts`.

### Drawing the week's goals

- Three goals a week, the same for everyone, drawn from the week's seed by a pure function, `weeklyGoals(weekKey)` in `packages/core/src/combine/weekly-goals.ts`. Targets are tuned so an active player (3–5 games a week) finishes two and a keen one finishes all three.
- No table for the goals themselves: they're a function of the week. Progress is computed from `progress` rows on read (`GET /api/combine/weekly`), so there is nothing to keep in step. Cache per user per week in memory if it shows up in timings.

### Rewards

Recognition, not points: each goal finished fills a mark on the week; finishing all three adds a week to a **weekly streak** shown in the account and Scores sheet. (Open question 2.)

## 3. The app

- **Where it lives.** A "This week" entry in the mode menu beside Endless and the daily: the weekly game, the three goals with progress bars, and days left. Follows `docs/11_12_2026-APP-DESIGN.md` (sheets, lists, headers); fold the new decisions into it in the same change.
- **In a game.** A goal's progress ticks over in a notice when a game finishes ("Weekly goal: 2 of 3 challenges"), never during play.
- **Game over** on the weekly game: rank and the leaderboard link, as the daily's. Practice games say "Practice, not ranked".
- **Leaderboard sheet**: the Scores sheet gains a "This week" tab.
- **Share text** for the weekly game, with a preview at `/admin/share` (ways of working: anything a player sees outside the app gets an admin preview in the same task).
- No push notifications in this runbook (a separate decision: a new outbound channel).

## 4. Server and engine changes, in order

1. `weekly-window.ts`, `weeklySeed`, `weeklyGoals`: pure, tested.
2. Engine: optional `week` field plus the goal counters on `GameState`; `ENGINE_REVISION` bump; strip-replay test; fixtures re-recorded (they may differ only by the new fields).
3. Server: `newServerGame({ week })`, `runs/start.ts` accepting `week` (400 for any week but the current one, 409 or practice when already ranked), `progress-writer.ts` writing `week`, `practice` and the counters.
4. API: `GET /api/combine/weekly` (week key, theme, ends at, goals and progress, ranked game if any), the weekly leaderboard.
5. App: mode entry, sheet, game over, notices, Scores tab, share text. EAS Update after the server deploy.

## 5. Admin

- `/admin/combine/weekly`: this week and next, the theme per week (default Everything), the drawn goals, and a preview of the first deal. Mirrors `/admin/combine/daily`.
- A week's theme can change only before the week starts.

## 6. Phases

### Phase 1: the weekly game

Steps 1–5 above for the game and its leaderboard; no goals yet.

Exit criteria: two signed-in accounts get the same first deal and the same tiles after the same moves; a second finished game is practice; the leaderboard lists only ranked games of the current week; contract and unit tests green; deployed and OTA live.

### Phase 2: weekly goals

The counters, `weeklyGoals`, the goals in `GET /api/combine/weekly`, the app's goal list and notices, the weekly streak.

Exit criteria: a week's goals are the same for every player; a game's counts move the goal bars after it finishes; a goal never changes any score; tests for each goal kind.

### Phase 3: tuning

After two weeks live: compare finished-goal rates against the targets in section 2 and adjust the target tables (record each change in this runbook).

## 7. Open questions (for the owner)

1. **Attempts**: one ranked game a week then practice (recommended), or best of several?
2. **Rewards for goals**: the weekly streak and marks (recommended), or something more (a cosmetic, a title)? Nothing that adds score.
3. **Theme**: Everything every week, or rotate themes week to week?
4. **Signed-out players**: can they play the weekly game unranked? (Recommended: yes, as practice, with a sign-in nudge at game over.)
