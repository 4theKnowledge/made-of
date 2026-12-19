# Combine endless missions rework (T-0839)

Status: design, approved by the user 19 Dec 2026. Not built yet.

## Why

Endless missions date from the proof of concept (T-0458). Since then, these have landed on top of them:

- lives and turn budgets (T-0459)
- variety weights (T-0615)
- rewards (T-0720)
- escalation (T-0721)
- streaks (T-0722)
- head starts (T-0723)
- challenges (T-0724)
- sub-kinds in the KB (T-0802)

The deal itself never changed. In play this shows up as follows.

- **A head start at level 25 plays like level 1** (user playtest, 19 Dec 2026). Missions draw only from what this run can make (T-0466), so a fresh board means level-1 targets.
- **Difficulty stops rising at level 10.** `extraNeed` caps at +2 at level 10, and `turnsScale` reaches its 0.75 floor at level 10.
- **Pay keeps rising with the level number, with no cap.** `rewardScale` adds 10% a level, and level-up points are `LEVEL_POINTS * chapter`. A head start therefore pays level-25 rates for level-1 work. Each failure lets the player restart at their highest checkpoint and climb from it more cheaply than they reached it.
- **Cards are random chores with no direction.** Most are "make X", one step from what is on the board. Sub-kinds only reach the kind mission. "Finished things" uses a fixed list of five top-level kinds.

The goal is to make endless feel like it is going somewhere: each level a little deeper and more varied than the last, with a head start that is worth taking and fair to score.

## Goals

1. **Each level has a focus.** A level picks a sub-kind the player can nearly reach, and its cards lean towards it. The player sees it ("Level 7 · Kitchen and home").
2. **Difficulty comes from depth.** Make targets sit further from what the player holds as levels rise, and keep rising after level 10.
3. **Head starts deal from the collection.** A level-N start draws targets from what the player has made in this theme, at level-N depth.
4. **Pay grows with levels climbed, not the level number.** A head start no longer inflates score.
5. **"Finished things" knows sub-kinds.**
6. **Chain missions come back only if the simulator says they are fair.** Combine's chains are unchanged; the cascade tuning in December was Forge's.

## Non-goals

- Daily runs. They have no missions; the manifest, solver and leaderboard are untouched.
- New mission card art or a new screen. Cards keep their look. The only new things on screen are the focus label and a steps line.
- Authored quest lines curated by admins (approach C below).
- Changing how the best-level stat or the leaderboard rank. They keep ranking on score and showing "level 30 from 25". Fair pay makes score fair.
- The web Combine UI. The web is frozen (app first). The engine change reaches the web because the engine is shared, but the web needs no new UI. It must not break: it simply doesn't show the focus label.

## Anti-goals: failure even if it works

- **A level-1 player gets deep or unreachable targets on turn 1.** T-0466 fixed this once; normal runs from level 1 must stay as gentle as today.
- **A target the dealer can't feed.** A mission that needs intermediates the tray never offers is a lost life the player couldn't prevent.
- **Every card on a level is the same sub-kind.** The focus leans; it doesn't monopolise.
- **Head starts become worse than playing up.** Fair is the aim, not a penalty.
- **The device predicts a mission.** Missions stay the server's to draw (`rng.blind`, T-0647).

## Constraints

- **Pure and deterministic.** All of this lives in `packages/core/src/combine/engine` (no platform globals). Every random choice uses the run's RNG, so the server replays the same deal.
- **Breaking engine change.** It changes the deal, scoring and state the reducer reads.
  - Bump `ENGINE_VERSION` (21 to 22) and `APP_ENGINE_VERSION`.
  - Regenerate the recorded-run fixtures (`npm run fixtures:record`) in the same commit.
  - In-flight runs are ended and banked, as CLAUDE.md describes.
  - Ship an EAS Update in the same change.
- **Content.**
  - Source for the simulator: the prod database, read-only, through the standing route (the URL from its mode-600 file, never printed). The Everything theme's items (kind, sub-kind), recipes and membership go to a scratchpad JSON that the simulator loads.
  - Prod's Everything theme (1,006 items, 1,078 recipes) traces back to three base ingredients, so depth must be measured from what the player holds, never from the bottom of the tree.
  - The seed data (`src/data/*.data.ts`) has no sub-kinds, so the simulator must run on a bundle built from prod content. Read it read-only, keep it in the scratchpad, never commit it.
- **Dealer.** It already feeds open make targets (`missionTargets` into the novelty focus, `deal.ts` ~735), but only a recipe whose parts are all usable now. A deeper target needs the dealer to feed the next step on its path.

## Approaches

**A. Tune the current deck.** Raise the escalation caps, include the lifetime collection for head starts, and pay by levels climbed.
- Small and low-risk.
- Leaves the core complaint: cards stay one-step random chores with no direction, and sub-kinds stay unused.

**B. Level focus plus depth (picked).** Each level picks a reachable sub-kind and its cards lean to it. Make targets are chosen by steps from what the player holds, with the window widening by level. Head starts include the collection. Pay counts levels climbed.
- Uses the KB's new structure.
- Gives each level a reason.
- Fixes the head start at the root.
- Costs a dealer change (feeding paths) and real simulator work.

**C. Authored quest lines.** Admins curate per-sub-kind mission sets ("Bakery: flour, bread, cake").
- The most crafted feel.
- But it is content work that doesn't scale to 1,000+ items, it adds an admin surface, and it goes stale as the KB grows.

The user picked B on 19 Dec 2026.

## Design

### 1. Reach: steps from what the player holds

`have` is the set of tiles a part can come from without making it: the bundle's base items, plus this run's `found`, plus what is on the board and in the hold. For a head start, add the lifetime collection (section 4).

There are two measures, one for parts and one for targets:

- `cost(x)`, as a part: 0 if `x` is in `have`; otherwise `depth(x)`.
- `depth(x)`, as a target: the fewest makes to make `x` yourself. That is the minimum over its recipes of 1 plus the sum of `cost(part)` over the parts.

A target is any output not made this run, as today, including items in the lifetime collection. Its difficulty is `depth`, which is always at least 1, so an item the player holds or has collected can still be a target: you make it again, and that takes at least one combine.

Count each distinct missing intermediate once. Cap the search at the deepest window in use (4), so it stays cheap.

Builder check, 19 Dec 2026: an earlier draft used a single `steps` that was 0 for anything in `have`. That made a head start's collection unusable as targets and contradicted section 4.

- Compute it once per deal over the bundle, and memoise it per state if needed.
- It is deterministic, with no RNG.
- Keep the path (which recipe for each step) for the dealer (section 5).

### 2. Level focus

**When it is picked.** At each level start (new game, level up, and after a challenge), the run picks `state.focus`. Challenge levels keep their single challenge card and pick no focus.

**What qualifies.** A sub-kind, or a top-level kind when the item has no sub-kind, with at least 3 distinct outputs whose `depth` falls in the level's window.

**How it is weighted.**
- By `kindVariety`, so root kinds stay rare.
- Down-weighted if it was the focus in either of the previous two levels.
- When nothing qualifies, there is no focus and the deal works as today.

**How it shapes the cards.**
- Make targets in the focus weigh ×3.
- A kind mission prefers the focus's sub-kind.
- At most two of the three cards on show may be in the focus. The third is drawn as today, minus the focus, so the board never becomes one note.

**Where it shows.** The app's level bar shows the label: "Level 7 · Kitchen and home". The bundle carries `subkindLabel` but not the label of a top-level kind, so a focus on a top-level kind needs that label. The builder chooses whether it comes from the bundle or from the app's taxonomy (`apps/app/src/lib/taxonomy.ts`).

### 3. Depth window and escalation (by `chapter`, 0-based)

| Levels (1-based) | Make target `depth` |
|---|---|
| 1–3 | 1 |
| 4–9 | 1–2, leaning to 2 from level 6 |
| 10–19 | 2–3 |
| 20+ | 3–4 |

- This replaces the small-recipe lean `sizePow`; recipe size still sets the make reward.
- **Turn budget.** `missionTurns` covers the whole path: the current per-recipe budget times `depth`, then `turnsScale`.
- **Count missions** (kind, ship, fresh) need one more every 5 levels, up to +4 (level 20). Was +2 at level 10.
- **Turn floor.** `turnsScale` falls to a 0.6 floor (level 16). Was 0.75 at level 10.

The numbers above are starting values. The builder tunes them with the simulator against the acceptance targets in section 8.

### 4. Head starts deal from the collection

- For a run with `startLevel > 1`, `have` and `makeableRecipes` include `lifetimeKnown`. The dealer's novelty `allowed` already lets it deal lifetime items.
- The depth window applies from the start level, so a level-25 start gets 3–4-step targets built on what the player has made.
- Runs from level 1 keep T-0466's rule: `have` is this run only. The dealer may still hand a returning player a collection item as a tile, as it does today (novelty `allowed`), which can make a path shorter than its `depth`. That is accepted, and the simulator measures it with a returning-player career (several runs, collection carried over).
- "The collection" is the shared endless collection (`lifetimeKnown`, filtered to the theme's bundle, as the engine does today). It is not per theme. No schema change.
- A head start the collection can't support (too few lifetime items for the window) falls back to the widest window that has targets. It never deals nothing.

### 5. The dealer feeds paths

- `missionTargets` becomes, for each open make target, the next makeable step on its kept path: the first intermediate whose parts are all usable now.
- Today the novelty focus rejects a recipe whose output is already in the lifetime collection unless that output is a mission target (`live` in `deal.ts` ~737). Path steps count as mission targets for that check, so an intermediate the player has collected before is still fed.
- The novelty focus feeds that recipe's missing parts, as today.
- When the target itself becomes makeable, it is fed directly, as today.

### 6. Pay by levels climbed

`climbed = chapter - (startLevel - 1)`, where `startLevel` is 1 for a normal run.

- `rewardScale(climbed)` replaces `rewardScale(level)`.
- Level-up points are `LEVEL_POINTS * climbed`.
- The difficulty knobs (window, counts, turns) still follow `chapter`. A head start plays at its level but is paid as if it began at level 1.
- The game-over and history copy are unchanged ("Level 30, from level 25").

### 7. Finished things by sub-kind

`isFinishedThing` = terminal and finished, where finished means:

- the item's kind is `object`, `tool` or `information`, with any sub-kind; or
- its sub-kind is `dish`, `baking`, `sweet` or `drink` (food made to be eaten); or
- its sub-kind is `component` or `electronic-part` (built parts).

It excludes `produce`, `ingredient` and `body-part`. An item with no sub-kind falls back to today's kind list.

### 8. Chain missions: measure, then decide

Add the chain mission to the simulator at a 0.1 weight.
- If at least 70% of chain cards finish within their turn budget, ship it at that weight.
- If not, it stays off, and the reason goes in the landing comment.

### 9. Acceptance (simulator on prod content, Everything theme)

The novelty-sim harness gets a mission mode. It plays whole runs with a greedy mission-chasing player and reports per level:
- completion rate
- turns per mission
- distinct targets per run
- share of cards in the focus
- mean `depth`

Targets:

| Check | Target |
|---|---|
| Completion rate, levels 1–3 | at least today's (no harder start) |
| Completion rate, levels 20–25 | lower than levels 1–3, but a run from level 1 still reaches level 10 in at least half of the simulator runs |
| Head start at 25 vs organic level 25 | completion rate within 10 points of each other |
| Distinct make targets per 10 levels | higher than today |
| Unfeedable targets | none: every make target dealt is reached by the simulator player in at least one of 20 seeds |

## UI (app only)

- **Level bar:** "Level N · <focus label>", in the existing row. No new row, so the board doesn't move. Mono and muted, like the streak.
- **Make cards:** a muted second line "3 steps" when `depth > 1`. One-step cards look as they do today.
- **How to play (T-0716):** the missions section adds one line about the level focus and that deeper levels ask for things further away. It also says head starts pay from level 1.
- **The design doc:** fold the focus label, the steps line and the head-start pay rule into the endless bullets of `docs/11_12_2026-APP-DESIGN.md` in the same change.

## Left to the builder

- Data structures for `cost` and `depth`, the kept paths and memoisation.
- Exact window shapes and weights within the acceptance targets.
- How `state.focus` is serialised. It is new state the reducer reads, so it is part of the breaking bump; old states never load into the new engine.
- Simulator harness details and the prod-content loader (read-only, scratchpad only).
- Test cases:
  - `cost` and `depth` on small hand-built bundles
  - the focus never fills all three cards
  - a head start draws from the collection
  - pay counts levels climbed
  - finished things by sub-kind
  - the blind device never draws a mission

## Changed after tuning (19 Dec 2026)

The mission simulator (`src/combine/__tests__/mission-sim.ts`, on a read-only export of the live Everything theme) moved these numbers and one rule. Full results are on T-0839.

- **Head starts ease in and don't count the collection as held.** Counting the collection made even one-step targets hard: the parts still had to be dealt. Head starts at 25 finished about 40% of cards and ended about 4 levels in. Now targets are measured from what's in play, as in a game from level 1. A head start's first level plays like half its level, and each level climbed catches up three (`missionLevel`). The collection still decides what is new to the player. Level-25 starts then finish 57–84% of cards at levels 25–29. Your call, 19 Dec 2026.
- **Depth windows:**
  - Levels 1–3: one step only. The window never widens up.
  - Levels 10–39: 2–3 steps, leaning to 2 until level 29.
  - Level 40 and up: 3–4 steps.
- **Turn floor 0.7**, not 0.6.
- **Focus:**
  - Make cards draw from the focus first 70% of the time; a ×3 weight was too faint.
  - Never a root kind such as cosmic or element.
  - Kind cards lean to the focus only when 3 or more of it can be made now.
  - A focus counts only things still to make.
  - Its label is the kind cards' plural ("Dishes").
- **Chain missions stay off.** They finished 3% in the simulator.
