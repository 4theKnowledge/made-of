# Combine endless missions rework: implementation plan (T-0839)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Endless missions get a sub-kind focus per level, targets chosen by recipe depth from what the player holds, head starts that draw on the collection, and pay by levels climbed.

**Architecture:**
- A new pure module, `reach.ts`, computes `cost` and `depth` for a run. `drawMission` picks targets by a level-dependent depth window and leans to `state.focus`.
- The dealer feeds the next step on each target's path.
- It is all one breaking engine change: `ENGINE_VERSION` 21 to 22, with fixtures regenerated and an iOS OTA.
- A simulator on a read-only prod export tunes the numbers against the spec's acceptance targets.

**Tech stack:** TypeScript, vitest, tsx scripts, Expo/React Native (`apps/app`).

**Spec:** `docs/19_12_2026-COMBINE-MISSIONS-REWORK.md`. Read it first; section numbers below refer to it.

## Global constraints

- `packages/core` is pure: no `process`, Node or DOM globals. Every random choice uses the run's RNG (`rand(rng)`). Lint with `npx eslint packages/core/src/combine`.
- `ENGINE_VERSION` 21 → 22 and `APP_ENGINE_VERSION` 21 → 22 in the same commit as the regenerated fixtures (`npm run fixtures:record`).
- Missions are never drawn on a blind RNG (`state.rng.blind`, T-0647).
- Daily runs are untouched: nothing here runs when `state.missions` is null.
- Prod content is read-only. The export lives only in the scratchpad (`/tmp/claude-1000/s/853127700218/scratchpad/kb-everything.json`). The DB URL is read from its mode-600 file and never printed.
- Numbers from the spec:
  - depth windows: levels 1–3: 1; 4–9: 1–2, leaning to 2 from level 6; 10–19: 2–3; 20+: 3–4
  - count missions: +1 every 5 levels, max +4
  - `turnsScale` floor 0.6
  - focus weight ×3, at most 2 of 3 cards in focus, at least 3 outputs to qualify
  - chain missions only if at least 70% finish, at weight 0.1
- Copy: "Level N · <focus label>"; a depth line "N steps" only when depth > 1.

## Review focus

1. **A bundle with no sub-kinds** (the seed data, older bundles): focus falls back to top-level kinds or none, and the deal works as today. Test in Task 4.
2. **A head start whose collection is tiny** (a new account's first level-5 start): the window widens until targets exist, and never deals nothing. Test in Task 6.
3. **A target with two recipes sharing intermediates:** `depth` counts a shared intermediate once and picks the cheaper recipe. Test in Task 1.
4. **A level up while a deep make card is mid-path:** the card keeps its target and the dealer keeps feeding its path. Test in Task 5.
5. **A redraw (T-0725) during a focused level:** the new card obeys the focus cap. Test in Task 4.

---

### Task 0: Prod export and a mission simulator (baseline)

**Files:**
- Create: `scripts/export-theme-snapshot.ts` (read-only; writes JSON to the path given as its argument)
- Create: `src/combine/__tests__/mission-sim.ts`

**Interfaces:**
- Produces:
  - `loadSnapshotBundle(path: string): ThemeBundle`, exported from `mission-sim.ts`
  - CLI `npx tsx src/combine/__tests__/mission-sim.ts <snapshot.json> [runs=40] [maxMoves=1500] [--start=N] [--career=K] [--chains]`
  - Output: one line per level, `L<n> done% turns/mission distinct depth focus%`; then the reach-level-10 rate and an unfeedable-target count.

- [ ] Write the export: select the theme's live members (`item_combine_themes`, theme `everything`) with `kind`, `subkind` and the kinds' labels, and their recipes in the shape `buildThemeBundle` takes. Write JSON. It does no writes to the database.
- [ ] Run it against prod with the URL from its mode-600 file. Expected: a file of about 1,006 items and 1,078 recipes.
- [ ] Write the simulator. Reuse `novelty-sim.ts`'s `options()` and greedy play, and add the mission chaser: prefer a combine whose output advances an open card, then whose output is on a make card's path, else the novelty pick. `--career=K` plays K runs carrying `lifetimeKnown`. `--start=N` passes `startLevel`.
- [ ] Run the baseline on the current engine: `--runs=40`, `--start=25 --career=5`, and `--career=5`. Save the output to the scratchpad as `mission-sim-baseline.txt` and quote it in the T-0839 comment.
- [ ] Commit the two scripts (not the JSON).

### Task 1: Reach (`cost` and `depth`)

**Files:**
- Create: `packages/core/src/combine/engine/reach.ts`
- Test: `src/combine/__tests__/reach.test.ts`

**Interfaces:**
- Produces:
  - `interface Reach { depth(id: string): number; path(id: string): CombineRecipe[] }`. `depth` returns `Infinity` beyond `REACH_CAP`. `path` gives the recipes to make, in order, ending with the target's own.
  - `function reachFrom(bundle: ThemeBundle, have: ReadonlySet<string>): Reach`
  - `const REACH_CAP = 4`
  - `function runHave(state: Pick<GameState, "found"|"board"|"hold"|"lifetimeKnown"|"startLevel">, bundle: ThemeBundle): Set<string>`: base, plus found, plus board and hold, plus `lifetimeKnown` when `startLevel > 1`.

- [ ] Write the failing tests, on a hand-built bundle with base a, b, c and recipes a+b→x, x+c→y, x+x→z, a+c→w, w+b→y:
  - `depth('x') === 1`; `depth('y') === 2` (min of x+c (1+1) and w+b (1+1)); `depth('z') === 2` (x counted once).
  - With `have` including x: `depth('x') === 1` and `depth('y') === 1`.
  - Something 5 steps deep returns `Infinity`.
  - `path('y')` has length 2 and ends with a recipe whose `out` is y.
  - `runHave` includes `lifetimeKnown` only for `startLevel > 1`.
- [ ] Run `npx vitest run src/combine/__tests__/reach.test.ts`. Expected: FAIL (module missing).
- [ ] Implement it.
  - Fixed-point relaxation over recipes, bounded at `REACH_CAP`: `cost(x) = 0` if `x` is in `have`, else `depth(x)`; `depth(x) = min over recipes of 1 + Σ cost(distinct parts)`.
  - Keep the arg-min recipe per item for `path`.
  - Deterministic tie-break: fewer parts first, then `recipeKey`.
- [ ] Run the test. Expected: PASS. Lint `packages/core`.
- [ ] Commit: `feat(core): Combine reach, steps from what the player holds (T-0839)`.

### Task 2: Finished things by sub-kind

**Files:**
- Modify: `packages/core/src/combine/engine/missions.ts` (`isFinishedThing`, `FINISHED_KINDS`)
- Test: `src/combine/__tests__/missions.test.ts`

- [ ] Write the failing test `finished things follow sub-kinds`. For a terminal item:
  - kind `object` with sub-kind `toy` → true;
  - `food` with `dish` → true; `food` with `produce` → false; `food` with `ingredient` → false;
  - `part` with `component` → true; `part` with `body-part` → false;
  - `food` with no sub-kind → true (fallback to the old list);
  - a non-terminal object → false.
- [ ] Run it. Expected: FAIL on `produce`/`body-part`.
- [ ] Implement it.
  - `FINISHED_SUBKINDS = new Set(['dish','baking','sweet','drink','component','electronic-part'])`
  - `FINISHED_ANY = new Set(['object','tool','information'])`
  - An item with a sub-kind is finished if its kind is in `FINISHED_ANY` or its sub-kind is in `FINISHED_SUBKINDS`. Otherwise use the old `FINISHED_KINDS`.
- [ ] Run it. Expected: PASS. Commit.

### Task 3: Depth window and escalation in `drawMission`

**Files:**
- Modify: `packages/core/src/combine/engine/missions.ts`
- Test: `src/combine/__tests__/missions.test.ts`

**Interfaces:**
- Consumes: `reachFrom` and `runHave` (Task 1).
- Produces:
  - `MissionView.reach: Reach`, required; the engine builds it per deal.
  - `MissionView.climbed?: number`, used in Task 6.
  - `Mission.depth?: number`, set on make cards.
  - `function depthWindow(level: number): { min: number; max: number; lean: number }`, where `lean` is the preferred depth.
  - Exported constants: `ESCALATE_NEED_MAX = 4`, `ESCALATE_TURNS_FLOOR = 0.6`.

- [ ] Write the failing tests:
  - `depthWindow(0)` is `{1,1,1}`; `(3)` is `{1,2,1}`; `(5)` is `{1,2,2}`; `(9)` is `{2,3,2}`; `(19)` is `{3,4,3}`.
  - `extraNeed(20) === 4`; `extraNeed(40) === 4`; `turnsScale(16) === 0.6`.
  - On a fixture bundle, `drawMission` at level 12 never deals a make target with depth below 2. At level 0 it deals only depth 1.
  - A make card's `turns` equals the old per-recipe budget × `depth` × `turnsScale(level)`.
  - The make reward still follows `tierOf` × the recipe size.
- [ ] Run it. Expected: FAIL.
- [ ] Implement it.
  - `makePool` becomes outputs not in `found` with `reach.depth(o)` inside the window.
  - Weight `1 / (1 + |depth − lean|)`, times the existing lifetime-new and `kindVariety` weights. Remove `sizePow`.
  - When the window yields no target, widen by 1 each side up to `REACH_CAP` before falling back to depth 1.
  - Set `depth` on the card.
  - Update `ESCALATE_NEED_MAX` and `ESCALATE_TURNS_FLOOR`.
  - In `engine.ts` `dealMission`, build `reach: reachFrom(bundle, runHave(state, bundle))`.
- [ ] Run `npx vitest run src/combine/__tests__/missions.test.ts src/combine/__tests__/engine.test.ts`. Expected: missions PASS. The engine fixture tests fail on the changed deal; that is expected until Task 8. Note it, don't fix it here.
- [ ] Commit.

### Task 4: Level focus

**Files:**
- Modify: `packages/core/src/combine/engine/missions.ts`, `packages/core/src/combine/engine/engine.ts` (`GameState.focus`, level start, `dealMissions`, redraw), `src/combine/storage.ts` (both state↔stored mappings), `packages/contract/src/combine-runs.ts` (view field)
- Test: `src/combine/__tests__/missions.test.ts`, `src/combine/__tests__/engine.test.ts`

**Interfaces:**
- Produces:
  - `GameState.focus?: string | null`: a kind or sub-kind code.
  - `GameState.focusHistory?: string[]`: the last two focuses.
  - `function pickFocus(v: { bundle; rng; reach; level; recent: string[] }): string | null`
  - `MissionView.focus?: string | null`
  - `FOCUS_WEIGHT = 3`, `FOCUS_MAX_CARDS = 2`, `FOCUS_MIN_OUTPUTS = 3`
  - Contract: `focus: z.string().nullable().optional()` on the run view, and `depth: z.number().int().positive().optional()` on a mission if missions are schema-checked there.

- [ ] Write the failing tests:
  - `pickFocus` returns only a code with at least 3 outputs inside the level's window.
  - It returns null on a bundle with no qualifying kind.
  - It prefers sub-kinds; it uses the top-level kind for items with no sub-kind.
  - It down-weights the codes in `recent`: over 200 seeds, a recent code is picked under half as often as without `recent`.
  - Over 50 seeds × 30 deals, there are never 3 cards on show in the focus (`isOfKind`).
  - **Review focus 5:** `redraw-mission` on a level with two focus cards on show deals a non-focus card.
  - **Review focus 1:** on the seed bundle (no sub-kinds), a game runs 200 moves without throwing, and the focus is a top-level kind or null.
  - Challenge levels have `focus === null`.
- [ ] Run. Expected: FAIL.
- [ ] Implement it.
  - Pick the focus at new game (after the head start sets `chapter`), on every non-challenge level up, and when a challenge ends.
  - `drawMission`: in-focus make targets weigh ×`FOCUS_WEIGHT`, and kind missions prefer the focus. With `FOCUS_MAX_CARDS` focus cards active, exclude focus targets.
  - Thread `focus` through `storage.ts` exactly like `missionStreak`.
- [ ] Run the missions and engine unit tests (fixtures excepted, as in Task 3). Commit.

### Task 5: The dealer feeds paths

**Files:**
- Modify: `packages/core/src/combine/engine/missions.ts` (`missionTargets`), `packages/core/src/combine/engine/engine.ts` (`dealerViewFromState`), `packages/core/src/combine/engine/deal.ts` (~735 `live`)
- Test: `src/combine/__tests__/deal.test.ts`, `src/combine/__tests__/engine.test.ts`

**Interfaces:**
- Changes: `missionTargets(missions: Mission[] | null, reach?: Reach): string[]`. For each open make card, the `out` of the first recipe on `reach.path(target)` whose parts are all in `have`, or else the target itself.

- [ ] Write the failing tests:
  - With a depth-2 make card for y (a+b→x, x+c→y) and an empty `found`, `missionTargets` returns `['x']`. After x is made, it returns `['y']`.
  - In `deal.test.ts`, a path step whose output is in `lifetimeKnown` is still chosen as the novelty focus.
  - **Review focus 4:** a game with a depth-2 card that levels up mid-path keeps the card, and the next deal still feeds its next step.
- [ ] Run. Expected: FAIL.
- [ ] Implement it: in `live`, treat any `missionTargets` output as a target (the existing `targets.has(r.out)` branch). Pass `reach` from `dealerViewFromState`.
- [ ] Run. Expected: PASS. Commit.

### Task 6: Head starts from the collection, pay by levels climbed

**Files:**
- Modify: `packages/core/src/combine/engine/missions.ts` (`rewardScale` call site), `packages/core/src/combine/engine/engine.ts` (`LEVEL_POINTS * …` at ~1275 and ~794, `dealMission`)
- Test: `src/combine/__tests__/engine.test.ts`

**Interfaces:**
- Produces: `function levelsClimbed(state: Pick<GameState,'chapter'|'startLevel'>): number`, which is `chapter − ((startLevel ?? 1) − 1)` and never below 0. Exported from `engine.ts`.

- [ ] Write the failing tests:
  - A head start at 25 with a `lifetimeKnown` of 300 items deals make cards whose targets use collection items as parts. Some card has depth ≥ 3, and at least one target is reachable only through a collection item.
  - **Review focus 2:** a head start at 5 with `lifetimeKnown` empty deals 3 cards (the window widens) and never null.
  - Rewards: the first mission at a level-25 head start pays the same as the first at level 1 for the same kind and need (`rewardScale(climbed)`). The level-up points after one level from 25 are `LEVEL_POINTS * 1`. The level-up reward's points option uses `climbed`.
  - A run from level 1: `levelsClimbed === chapter`, so the pay is unchanged.
- [ ] Run. Expected: FAIL.
- [ ] Implement it: `MissionView.climbed` comes from `levelsClimbed(state)`; the reward uses `rewardScale(v.climbed ?? level)`; the window, counts and turns keep `level`.
- [ ] Run. Expected: PASS. Commit.

### Task 7: Chain missions, decided by measurement

**Files:**
- Modify: `src/combine/__tests__/mission-sim.ts` (the `--chains` flag deals chain cards at 0.1 through a test-only override of `KIND_WEIGHTS`), and possibly `packages/core/src/combine/engine/missions.ts` (`KIND_WEIGHTS`)

- [ ] Run `mission-sim --chains` with 40 runs on the Task 1–6 engine. Read the chain cards' finish rate within budget.
- [ ] If it is at least 70%, add `["chain", 0.1]` to `KIND_WEIGHTS` with a comment quoting the measured rate. Otherwise leave it off and update the comment above `KIND_WEIGHTS` with the measured rate and date.
- [ ] Post the numbers in a T-0839 comment. Commit.

### Task 8: Tune against acceptance, bump the engine, regenerate fixtures

**Files:**
- Modify: the constants in `missions.ts`/`reach.ts` as tuned; `packages/core/src/combine/engine/engine.ts` (`ENGINE_VERSION = 22`, doc comment line "22 = T-0839, …"); `apps/app/src/lib/engine-version.ts` (`APP_ENGINE_VERSION = 22`); fixtures under `src/combine/__tests__/fixtures/runs/` and `run-fixtures/`

- [ ] Run the simulator (40 runs each: from level 1, `--start=25 --career=5`, `--career=5`). Check the spec's section 9 table:
  - levels 1–3 done% ≥ baseline;
  - reach level 10 in ≥ 50% of runs;
  - head start 25 vs organic 25 within 10 points;
  - distinct make targets per 10 levels > baseline;
  - 0 unfeedable targets over 20 seeds.
- [ ] Tune the window lean, `FOCUS_WEIGHT` and the turn floor until every row passes. Record the final table in a T-0839 comment.
- [ ] Bump both versions. Run `npm run fixtures:record`, then `npx vitest run src/combine`. Expected: PASS, including `app-engine-version.test.ts`.
- [ ] Commit, with the fixtures in the same commit.

### Task 9: App UI, How to play and the design doc

**Files:**
- Modify: `apps/app/src/screens/combine/hud.tsx` (level row ~290), `apps/app/src/screens/combine/sheets.tsx` (mission sheet row ~894), `apps/app/src/screens/combine/howto.tsx`, `apps/app/src/screens/combine/api.ts` (view type: `focus`, `Mission.depth`), `docs/11_12_2026-APP-DESIGN.md`

- [ ] Level row:
  - After the bar, add mono, muted text " · <label>". The label is the focus's sub-kind label from the bundle items (`subkindLabel` of any item with that sub-kind), or the top-level label from `apps/app/src/lib/taxonomy.ts`.
  - `numberOfLines={1}`, with no change to the row height.
  - The accessibility label adds "Focus: <label>."
- [ ] Missions sheet row: when `m.depth > 1`, show "N steps" as a muted line under the title, and add it to the card's accessibility label. The 40 pt card itself is unchanged; its single line has no room. This is the builder's call within the spec's "steps line", and it goes in the design doc.
- [ ] How to play: add one line each:
  - "Each level has a focus, and its missions lean towards it."
  - "Deeper levels ask for things several steps away."
  - "A head start pays as if you began at level 1."
- [ ] Design doc: fold the focus label, the steps line in the sheet and the head-start pay rule into the endless bullets.
- [ ] Run `cd apps/app && npx tsc --noEmit -p . | grep -v "'/match'"`. Expected: no output.
- [ ] Preview on the web harness at 390 pt (port 8094, light and dark) with a level that has a focus. Screenshot to the scratchpad and check the row doesn't wrap.
- [ ] Commit.

### Task 10: Ship

- [ ] Run the repo's pre-commit checks: `git diff --cached --stat`; the staged-snapshot type check; the app type check; coverage (1637+ passing, no lower floors); and `npx eslint packages/core/src/combine`.
- [ ] Push. Wait for both "CI" and "Live app" on the sha, and both Railway deploys to reach SUCCESS.
- [ ] Publish the OTA from a clean worktree of the sha with `--clear-cache`. Check the bundle markers (1 1 1 2) and compare its size with update 01a28b4b.
- [ ] Post the T-0839 landing comment, set status done, and append to the changelog: "Endless missions: a focus each level, deeper targets as you climb, head starts that use your collection and pay fairly".
