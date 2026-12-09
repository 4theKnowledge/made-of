# Making Combine endless fun

**Status (2026-12-09):** scoping only, nothing changed (T-0454; repeat-make problem and option G added in T-0455). **Decided 2026-12-09:** build G → B → C, then playtest (T-0456; G T-0457, B T-0458, C T-0459). See "Decisions" below. **G landed (uncommitted, 2026-12-09):** in the career sim (`src/combine/__tests__/novelty-sim.ts`), combines per new item at 50–80% collection went from ~114 to ~13. Late-collection recipes all need 3–6 parts, so G also feeds one big recipe's parts at a time ("focus"). **B and C landed (uncommitted, 2026-12-09):** missions replace chapters in endless (3 open, 3 per level). Each mission has a turn limit (make 30+8×parts, fresh 40, kind 50, ship 60), and there are 3 lives; a level-up gives one back. Endless bests start score season 2. With these budgets the sim runs last ~110–130 turns, and every run ends on lives. How to play is now per mode (T-0461). Next: the user playtests, then tune the budgets and MISSIONS_PER_LEVEL. **Playtest round 1 (2026-12-10, T-0466):** missions are much more fun, but helpers piled up unused and runs got harder as the collection grew. Fixes: a level-up now tops up 2 helpers, aimed at the scarcest type, capped at 3 each. Make missions draw only from what this run can reach (items new to the collection are 3× likelier, not required). The new-item score bonus is paid on the first make in a run, not for items new to the collection. ENGINE_VERSION 14. Sim score@100: returning players went from ~23% below new players to ~7% below; helpers held at the end went from 30–50 to ~10. Playtesters say Combine endless is boring. This runbook explains why that is likely, lays out options with effort, and recommends a plan. Daily, Fast and the tutorial are out of scope except where a change would touch them.

**Bottom line:** yes, scope it. The biggest problem is **how slowly new things arrive**: for every new discovery the player remakes things they've already made dozens of times (T-0455). Behind that, endless has no goal the player can see or choose, no stakes, and a score that rewards patience rather than skill. Two fixes go together. The dealer has to aim at new recipes (G), because missions on their own still leave the board full of repeats. Missions (B) then give the run a goal, and they work best with a deadline that can be missed (C), because that's what gives a run an arc and an ending.

| Option | What it changes | Effort | Engine bump |
| --- | --- | --- | --- |
| **G. Dealer aims at new recipes** | Trays are weighted by whether they unlock a recipe you've never made, across your whole collection | **~2–3 days** | yes |
| **A. Quick wins** | Shorter opening for returning players, steadier chapter rewards, louder lifetime-new finds | **~1–1.5 days** | yes |
| **B. Missions instead of chapters** | Three visible "make this" cards drive the run; finishing missions levels you up | **~4–5 days** | yes |
| **C. Stakes: deadlines + lives** | Missions have turn budgets; missing one costs a life; three misses end the run | **+1.5–2 days** on B | yes |
| **D. Perk picks** | At each level-up, pick 1 of 3 run modifiers (roguelite) | **~4–6 days** | yes |
| **E. Score juice** | Discovery streak multiplier, combo meter, chain call-outs | **~1–2 days** | yes |
| **F. Collection hunts** | Named sets in the collection book (Kitchen, Metals…), badges on completion | **~2–3 days** | no |

**Recommendation: G first (~2–3 days, then ship), then B + C behind a playtest flag (~6–7 days), playtest, then D or E depending on what the playtest says.** G is the cheapest fix for the biggest complaint, and the existing sims can measure it before anyone plays it.

---

## Why endless reads as boring

Playtest feedback says endless is boring. Reason 0 is what playtesters report directly. The rest come from reading the code and earlier tasks. We're skipping in-app analytics: the playtest reports are clear enough to act on.

0. **New things arrive too slowly (the core problem).** Playtesters say that for every new discovery they remake things they've already made ~50 times. The dealer produces this by design:
   - **It weights tiles, not outcomes.** `pickWeighted` (`src/combine/deal.ts`) asks only "has the player found *this tile*?" (`DISCOVERED_WEIGHT` 0.2 vs 1). It never asks the question that matters: "would this tile, with what's on the board, make something the player has never made?" A tile whose only live recipe is one you've made 50 times gets the same weight as a tile that opens a new one.
   - **Base tiles are never penalised.** Raw ingredients (hydrogen, water, wood) are never "found" and are exempt from the make-count penalty (T-0361), so they always deal at full weight. Most of their recipes are ones the player already knows.
   - **The playability guarantee favours repeats.** Every tray has to be playable within one or two placements (`playsInOne` / `playsInTwo`). Any combine passes that test, and a known two-part recipe is the easiest way to pass it. So the guarantee in effect promises a repeat.
   - **The dealer's memory is per run.** `found`, `madeCounts` and the recent-makes block reset every run. Something you've made 200 times across past runs looks fresh to the dealer at the start of each run. Chapter progress also counts per-run finds, so the game itself asks you to remake known things.
   - **The make-count penalty is soft.** An item made 20 times this run still deals at 25% weight (`MADE_COUNT_PENALTY_K = 0.15`). It spreads out *what* you repeat; it doesn't push you toward anything new.
   - **The fix was designed, then shelved.** T-0274/T-0279 built a creatability-weighted dealer as a sim strategy (the `weightOverride` hook plus `discovery-sim.ts`), but it never shipped. That sim measured ~2.5 combines per *run-new* find, and nobody has measured it per *lifetime-new* find, which is what the player feels.

   New mechanics like missions only partly hide this. A mission tells you what to aim for, but if most trays still complete known recipes, the board stays full of repeats. The dealer needs fixing as well (option G).

1. **No goal you can see or choose.** The only target is a cumulative count of unique finds: 10, 18, 32, 58, 105, 189… (`CHAPTER_A=10, CHAPTER_B=1.8`, `src/combine/progression.ts`). The ChapterBar shows "x / y". The player never decides *what* to go after. The dealer decides, and the player combines whatever arrives. That makes for low agency. Daily is different: it has a named find-list, and that is the version of the game with a shape.
2. **Rewards thin out as the run goes on.** Chapter gaps grow by ×1.8 each time: 8 finds, then 14, then 26, 47, 84. Chapter-up is the only real beat (`100 × chapter` score, helper top-up, tray reset, hold slots: `afterMove` in `src/combine/engine.ts`). So rewards get rarer just when the board has the most going on.
3. **Every run starts from zero.** `state.found` is per run, so chapter progress resets each time. A returning player re-makes hydrogen → helium → star to reach chapter 1 again. These are "discoveries" for the chapter bar but already in their collection, so they get the run-find sound and no ★ (`CombineBoard.tsx:1351–1392`). T-0135 measured the opening at ~55 moves in chapter 0 and ~107 in chapter 1, with the most-repeated tile dealt 21 times in chapter 0 (promote-aware sim). That's the slog, and returning players repeat it every run.
4. **No stakes.** An endless run ends only when there's no legal action left or the player banks (`finish`). Crumble is gentle on a quiet board (60 moves of TTL under 30% occupancy), helpers keep topping up, and Wipe rescues a full board. Nothing can be lost, so nothing feels tense.
5. **Score measures patience.** Points are about `20 × tier × chain × recipe-size` per combine, plus shipping and chapter bonuses. A longer run always scores higher, so the "best score" a player chases is mostly a measure of how long they kept going. Endless also has no public ladder (`/leaderboard` is daily-only; endless has a personal best in `StatsPanel`). The game is meant to be a high-score game first, and right now its score doesn't reward skill.
6. **No natural end to a session.** With no finish line and no failure state, players drift off rather than finish. That feels like boredom even when the minute-to-minute play is fine.

Daily doesn't have 1, 5 or 6: it has a named list, a turn count that rewards skill, and a finish. That's the strongest argument that missions (a named list in miniature, renewed continually) are the right direction.

## Option G: the dealer aims at new recipes (~2–3 days, ENGINE_VERSION bump)

This targets the core problem directly, and it helps every mode built on the dealer, missions included.

- **Give the dealer the lifetime collection.** At `newGame`, stamp `lifetimeKnown` (the player's endless discoveries for this theme) into `GameState`, the same way `starterPool` is passed in today. Stamping it into the run keeps the server replay deterministic. Use it in place of the per-run `found` wherever the dealer decides what's fresh.
- **Weight tiles by what they unlock.** For each candidate tile, check whether it completes or advances (with board + hold + tray) a recipe whose output is **not** in `lifetimeKnown ∪ found`. A boost of e.g. ×3 for "completes a new recipe" and ×1.5 for "advances one" applies to base tiles too, which ends their free pass. The `weightOverride` hook and the `creatability` strategy from T-0279 are where to start.
- **Make the guarantee favour new play.** Keep "playable in one or two", but require that at least one tray in every *k* (e.g. 3) offers a play producing something never made before, while the frontier still has any. The same check feeds the "reachable now" column, so the player can see the new option.
- **Stop rewarding repeats.** Score a recipe less each time it's made in a run (e.g. ×0.5 after the 3rd make, ×0.25 after the 6th), and give lifetime-new finds a large bonus. Repeats then cost a player points rather than padding the score.
- **Check it in the sims before shipping (not player analytics).** Add makes per lifetime-new discovery (combines ÷ items new to the collection) to `discovery-sim.ts` / `promote-sim.ts`, seeded with a "returning player" collection (e.g. 60% of the theme) as well as a fresh one. Compare baseline vs G on the same seeds, and check that the board stays playable (game-over rate and turns per tray shouldn't get worse). Target: under ~8 makes per new find, against the ~50 playtesters describe.

**Risk:** an aggressive novelty bias can deal trays whose new recipe needs three or four parts the player can't assemble, which feels worse than a repeat. The every-*k*-trays rule and the sims' game-over rate are the guard against that. The pantry (T-0393) is the backstop.

## Option A: quick wins (~1–1.5 days, ENGINE_VERSION bump)

All within the current design, and safe to ship before B:

- **Head start for returning players.** Start endless runs at chapter `min(2, f(lifetime finds in theme))`, with that chapter's helpers and hold. The starter pool already draws from the lifetime collection (`starterPool`, T-0302). This removes the ~150-move slog for anyone who has already been through it.
- **Steadier rewards.** Flatten the curve, e.g. `b=1.5` or a linear tail after chapter 4, so chapter-ups don't dry up.
- **Make lifetime-new finds a bigger moment.** A run-new find that is already in the collection should be quiet. A lifetime-new find should be loud and worth real score (e.g. ×3 the combine points). That ties score to exploring rather than grinding. (This is also part of G.)

This helps points 2 and 3, and softens 0, but not 1, 4, 5 or 6. On its own it makes endless less of a slog, but no more fun.

## Option B: missions instead of chapters (~4–5 days, ENGINE_VERSION bump)

### The player's view

In endless, the ChapterBar is replaced by a **mission strip** of three cards. Each is a small, concrete goal with a reward:

| Mission type | Example | Notes |
| --- | --- | --- |
| **Make X** | "Make bread" | The workhorse. X is drawn from the reachable frontier, preferring items missing from the player's lifetime collection. |
| **Make k of a kind** | "Make 2 metals" | Uses the `kinds` vocabulary. Adds variety and lets the player choose a route. |
| **Ship** | "Ship 2 finished things" / "Ship a tool" | Uses terminals and the shelf. |
| **Chain** | "Make a ×3 chain" | A skill goal. Rewards board setup. |
| **Fresh finds** | "3 new discoveries in 15 turns" | The old chapter goal in a small dose. |

Finishing a mission pays score (scaled by difficulty) and sometimes a helper charge, then a new card is dealt in its place. **Every 3 missions = level up**, which takes over everything chapter-up does today (helper grants, hold capacity, tray reset, Wipe unlock). So helpers, hold and Wipe keep working; only the driver changes.

This addresses 0 in part (a Make-X mission on a lifetime-new item plus the goal slot puts new recipes on the board, but only for the three missions, so the rest of the tray still needs G), 1 (named, chosen goals: three cards means the player picks a route), 2 (a reward every ~10–20 turns, at an even pace rather than ×1.8 gaps), 3 (missions point at lifetime-new items, so returning players skip the re-trek), and with C also 4–6.

### How it's built

Most of the machinery is the daily's, generalised:

| Need | Reuse | New |
| --- | --- | --- |
| Named targets in state | `manifest` / `manifestFound` pattern in `GameState` | `missions: Mission[]`, `missionsDone`, `level`. Default them in `upgradeState`; serialise in `serialise.ts` |
| Choosing a target | `softPool()` frontier (`progression.ts`) | `drawMission(state, bundle)`: picks from recipes 1–2 hops from `known`, using `state.rng` so the server replay is deterministic. Prefers lifetime-new via `starterPool`-style input; difficulty from hop distance (`combine_difficulty` is only measured for the active daily theme, so don't rely on it) |
| Getting the parts | `goalTiles` / `applyGoalSlot` (`deal.ts`, T-0393), `manifestPartnerBias` | Point `goalTiles` at Make-X missions as well as the manifest. Rate-limit the goal slot (e.g. at most one tray in three) so missions don't play themselves |
| Pantry rescue | `pull` + pantry (T-0393) | None. Already works in endless |
| Progress checks | The manifest check in `finishResolve` | One `updateMissions(state, recipe, event)` call after each combine/ship/chain |
| UI | `ManifestGrid.tsx`, ChapterBar's daily branch, toasts | `MissionStrip` (three cards, tap for DetailCard with recipe hint), completion toast, GameOverCard "missions done" row |
| Tutorial | The `chapters` lesson in `tutorial.ts` | Rewrite it as a missions lesson (copy plus `done` predicate) |

**Scope guardrails.**

- Endless only. Daily keeps its manifest and chapter pacing; `isClassic` paths stay shared, so gate on `mode === "endless"`. Fast and tutorial are untouched apart from the lesson copy.
- Bump `ENGINE_VERSION` (12 → 13). Stale runs are invalidated at deploy (T-0316), so in-flight endless runs end. Say so in the release note.
- Sims: extend `promote-sim.ts` / `discovery-sim.ts` with a mission-seeking player and report **turns per mission** (target ~10–20), **fraction of missions completable without pantry** (target >70%), and **lifetime-new finds per 100 moves** against today's baseline.

**Effort:** engine and dealer ~2 days (including tests and sims), UI ~1.5 days, tutorial and copy ~0.5–1 day.

## Option C: stakes, with deadlines and lives (+1.5–2 days on B)

Each mission gets a **turn budget**, sized from its difficulty (e.g. Make-X at 1 hop = 12 turns, 2 hops = 20). Missing one costs a **life** (♥♥♥). **Losing all three ends the run.** Option: a full level-up restores one life.

- This gives endless a beginning, middle and end, with sessions of roughly 10–25 minutes (to tune by sim).
- The score becomes about skill: a better player finishes more missions per life, so the best score means something and a public endless ladder becomes worth building (T-0012 / T-0037).
- Crumble and Wipe can stay as they are. The deadline provides the pressure, so it doesn't have to come from the board.
- **Risk:** it changes the mode's character from relaxed collecting to arcade. If players who like the relaxed side complain, keep a "Zen" toggle with no lives and no ladder. That needs only one flag in `newGame`.

Build B and C together behind a playtest flag (the gp_override idea from T-0165) and playtest **B alone versus B+C** to settle the question with data.

## Option D: perk picks (~4–6 days)

At each level-up, choose 1 of 3 run modifiers: "metals score ×2", "+1 tray slot", "crumble 25% slower", "chains start at ×2", "pantry pulls are free this level". This adds build decisions and run-to-run variety, which is the classic fix for "every run feels the same". It needs B (or chapters) as the cadence, a perk registry the reducer reads, and real balancing. Do it **after** B+C if playtests say runs feel samey. Don't do it first.

## Option E: score juice (~1–2 days)

A discovery-streak multiplier (consecutive turns with a new find), a visible combo meter, and louder chain call-outs. Cheap, and it improves the moment-to-moment feel, but it doesn't add a goal. It fits well with B; on its own it won't fix the boredom.

## Option F: collection hunts (~2–3 days, no engine change)

Named sets in the CollectionBook (Kitchen, Metals, Life, Tools) with a badge when each is complete. The schema mirrors `item_combine_themes` (or uses tags), and badges build on T-0080. This is a meta goal between runs that gives players a reason to start a run, but it does nothing inside one. Missions could later bias toward the player's incomplete hunts, which makes F a good follow-up to B.

---

## Recommended plan

1. **Option G** (~2–3d): sim baseline vs G on fresh and returning-player collections, then ship. This tackles the biggest complaint without changing the shape of the mode, so it's a clean test of whether the slow drip of new recipes was most of the problem.
2. **Option B + C behind a flag** (~6–7d): missions replace chapters in endless, with deadlines and lives switchable. They sit on top of G's dealer.
3. **Playtest** chapters vs B vs B+C. Ask: when did it start to drag, what were you trying to do then, and how often did you make something new?
4. Then **D** if runs feel samey, **E** if moments feel flat, **F** for between-run pull.

A's "lifetime-new finds are louder" is covered by G. Skip A's chapter-curve changes if B is going ahead; keep the head start only if B slips.

## Decisions

**Decided (2026-12-09):** 1 = replace chapters in endless (daily keeps chapters). 2 = lives on by default. 3 = new season. 5 = score plus rare helper charges. Still open: 4 (public endless ladder, after the playtest), 6 (repeat scoring: going ahead as part of G, which the new season covers), 7 (G endless-only: going ahead as recommended).

1. **Missions replace chapters, or sit alongside them?** Recommendation: replace them in endless (level-up takes over the chapter rewards), and keep chapters in daily.
2. **Deadlines and lives (C) on by default, or a hard mode?** Recommendation: on by default if the B-vs-B+C playtest favours it, with "Zen" as a no-ladder fallback.
3. **What happens to existing endless best scores?** Post-change scores aren't comparable. Options: start a new season (stamp `result.engine` / `result.season` on `progress` and show the new best separately), or let old bests stand. Recommendation: a new season.
4. **Public endless leaderboard?** Only worthwhile once C makes the score about skill. That's T-0012 / T-0037 territory.
5. **Should mission rewards include helper charges** (which makes them feel valuable), **or score only** (which keeps them clean for the leaderboard)? Recommendation: both, with charges rarer.
6. **Should repeat makes score less (G)?** It's the strongest signal that repeats are the wrong play, but it changes the score formula and so needs the same season decision as 3. Recommendation: yes, together with 3.
7. **Should G apply to daily too?** Recommendation: no. The daily's manifest solver measures difficulty against today's dealer, so a dealer change there would mean re-measuring. Gate G on `mode === "endless"` (and Fast if it helps), like the T-0317 `diversify` flag.

## Related

- `docs/07_11_2026-PROGRESSION.html`: the current chapter, dealer and crumble spec. Update it, or archive it in favour of a missions spec, when B lands.
- Tasks: T-0274 / T-0279 / T-0280 (creatability dealer research and the sims to reuse for G), T-0361 (make-count penalty), T-0135 (opening slog), T-0001 (recipe-complexity picker), T-0009 (after 100%), T-0038 (hardcore), T-0080 (theme completion badge), T-0231 (account XP), T-0012 / T-0037 (leaderboards), T-0393 (pantry + goal slot, reused here).
