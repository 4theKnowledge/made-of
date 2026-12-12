# Admin-made Combine missions

Status: not started (written 12 Dec 2026, T-0633). A plan to consult when you want admins to create and tune endless missions without a code change. Nothing here is built.

## The idea in one paragraph

Admins create **missions from the existing mission types** in `/admin/combine/missions`: "Make 3 foods", "Make 2 finished things", "Make bread", with their wording, reward, turn budget, how often they come up, and in which themes and from what level. Missions become **data** (a published, versioned catalogue in Postgres). Each run **copies the catalogue it starts with**, so an admin change reaches new runs only: nothing in flight is rescored or ended, and no engine bump or app update is needed for it. **New kinds of progress rule stay code** (see "What stays code").

## Today (what you'd be changing)

All in `src/combine/missions.ts`, engine wiring in `src/combine/engine.ts` (search `drawMission`, `advanceMission`):

| Piece | Where | What it does |
| --- | --- | --- |
| Types | `MissionKind = "make" \| "kind" \| "ship" \| "chain" \| "fresh"` | Each type is a progress rule in `advanceMission`: `make` = made the target item; `kind` = made anything of the target kind; `ship` = made a finished thing (`FINISHED_KINDS`, terminal); `chain` = a combine at chain ×2+ (`CHAIN_MULT`); `fresh` = a first find this run |
| How often each type is dealt | `KIND_WEIGHTS` (make 0.55, kind/fresh/ship 0.15, chain 0 = never dealt) | Scaled by variety pulls (`kindVariety`, `ROOT_KIND_WEIGHT`, `ACTIVE_KIND_WEIGHT`, `MADE_KIND_WEIGHT`, T-0615) |
| Targets | `drawMission` | Picked at deal time from what's makeable on this run's bundle: `make` from unmade outputs (small recipes and lifetime-new favoured), `kind` from kinds with ≥2 makeable outputs |
| Counts | `need`: make 1, kind 2, ship 2, fresh 3, chain 1 | Hard-coded per type |
| Rewards | make = 50 × tier points × parts (min 2); others 200, chain 250; 25% chance of a helper charge (`HELPER_CHANCE`, `HELPERS`) | |
| Turn budget | `missionTurns(kind, parts)` | make 30 + 8×parts, fresh 40, ship 60, others 50 |
| Wording | `missionLabel` on the server, **and again in the app** (`apps/app/src/screens/combine/format.ts` `missionLabel`) | The app builds the label from `kind`, so a new wording needs an app change today |
| Slots | `MISSION_SLOTS` 3, `MISSIONS_PER_LEVEL` 3, `START_LIVES` 3 | |

Every one of these is read by the reducer, so changing any of them today is a **breaking engine change** (`ENGINE_VERSION` bump, re-recorded fixtures, `APP_ENGINE_VERSION`, OTA; in-flight runs banked and ended). That's the cost this runbook removes for everyday tuning.

## The model

A **mission template** (one row) is what admins author. The engine turns a template into a dealt mission at deal time, as today.

| Field | Example | Notes |
| --- | --- | --- |
| `type` | `kind` | One of the code-defined types; the admin picks from a list |
| `target` | `{ kind: "food" }`, `{ item: "<slug>" }`, or `{ pick: "makeable" }` | `pick` keeps today's dynamic choice (any makeable output, weighted as now) |
| `need` | 3 | 1–10 |
| `reward` | `{ points: 300 }` or `{ formula: "make" }` | `formula` keeps today's tier × parts rule |
| `helper` | `{ chance: 0.25, from: ["swaps","hints"] }` or none | |
| `turns` | 50, or `{ formula: "make" }` | |
| `weight` | 0.15 | Relative chance among eligible templates; variety pulls still apply |
| `themes` | `["everything"]` or all | |
| `fromLevel` / `toLevel` | 2 / null | Lets the early game lean away from elements without code |
| `label` | "Make {need} foods" | Placeholders `{need}`, `{target}`; the server renders it |
| `note` | "Any food counts, even one you've made before." | Shown on the Journey card (today's notes live in `packages/core/src/combine/mission-examples.ts`) |
| `status` | `draft` / `live` / `retired` | Only `live` is dealt |

A **catalogue** is the set of live templates at a moment, with a version number (`combine_mission_catalogue.version`, bumped on every publish).

Today's behaviour is exactly one catalogue: four templates (make/pick, kind/pick, ship, fresh) with today's weights, counts, rewards and turn formulas. That is the seed, so switching to data changes no one's game.

## What stays code

- **A new progress rule** ("use a tool twice", "make 3 things in one turn", "clear the board"). It's a new `type`: an `advanceMission` branch, a `MissionTick` field if needed, tests, and an engine bump. After that, admins can make templates of it.
- **The variety logic** (`kindVariety` and friends) and the deal order. Expose its knobs as catalogue settings only once you've wanted to change them twice.
- **Lives, slots, level-up top-ups.** Game structure, not missions.

## Freezing per run (the safety catch)

The server checks every run by replaying its moves through the reducer. If the reducer read the live catalogue, an admin publish mid-run would deal different missions in the replay than the player saw.

So: **at `newGame`, the run stores the catalogue it will use**, in its state (`state.missionCatalogue`: the live templates, a few hundred bytes), alongside the version for analytics. Every later deal reads `state.missionCatalogue`, never the database. Replays reproduce exactly. A publish only affects runs that start after it.

This is the same pattern the run already uses for its theme bundle.

## Build plan

### Phase 1: missions as data in the engine (one breaking change)

- `MissionTemplate` type and a pure `drawFromCatalogue(view, catalogue)` that replaces the hard-coded deal in `drawMission`. Today's constants become the seed catalogue (`src/combine/mission-catalogue.ts`).
- `state.missionCatalogue` set in `newGame` from a catalogue passed in (the server loads it; tests pass the seed). Optional field; a state without it uses the seed, so older saved states still load.
- Server sends the rendered `label` and `note` in the thin view (`src/combine/thin-view.ts`); the app shows them and falls back to its own `missionLabel` when absent.
- **`ENGINE_VERSION` bump** (the deal reads new state), fixtures re-recorded, `APP_ENGINE_VERSION`, OTA. In-flight runs are banked and ended once (T-0619).
- Exit: a test that the seed catalogue deals byte-identical missions to the old code for the recorded fixtures' seeds (before re-recording); the whole suite green.

### Phase 2: storage and publish

- Tables: `combine_mission_templates` (the fields above) and `combine_mission_catalogue` (version, published_at, published_by, the frozen template set as JSON). Migration seeds today's catalogue as version 1.
- Server loads the latest published catalogue at run start (`src/api/combine/runs/start.ts`), cached in memory, reloaded on publish through the existing NOTIFY channel (`src/graph/live-sync.ts`).
- Admin API under `/api/admin/combine/missions` (list, create, edit draft, publish, retire), audit-logged like other admin writes. Publishing **never** invalidates runs.
- Exit: publish a changed weight locally; a new run deals with it, an in-flight run carries on with its copy, replay passes for both.

### Phase 3: validation and preview

- On save: the target must exist and be reachable in every theme listed (reuse the theme reachability validator); `need` must be reachable (a `kind` with ≥ `need` makeable outputs in that theme); label placeholders must resolve.
- **Preview before publish**: run the bot player the dealer and missions tests already use (`src/combine/__tests__/deal.test.ts`, `missions.test.ts`; the difficulty solver in `manifest-solver.ts` is another) for a few hundred runs per theme with the draft catalogue, and show: how often each template is dealt, completion rate, median turns to finish, misses (lives lost), and the share of the first 10 missions that target elements or stars. Show it next to the current catalogue's numbers.
- Exit: the admin page refuses an impossible mission, and the preview runs in under a minute.

### Phase 4: admin page

- `/admin/combine/missions`: a table of templates (type, label, weight, themes, levels, status), a form to create or edit, the preview, Publish. A history of catalogue versions with who published and a one-click "republish version N" (rollback).
- Analytics: a `mission_dealt` / `mission_done` / `mission_missed` event per mission with template id and catalogue version, via `track()`, so live numbers can sit beside the simulated ones.
- Exit: an admin creates "Make 3 foods", previews it, publishes, and sees it in a new run on the phone with no app update.

## Rollback

- **A bad publish:** republish the previous catalogue version from the history (Phase 4), or `UPDATE` the latest pointer back (Phase 2). New runs use it immediately; runs started under the bad one keep it until they end. To end those too, invalidate their runs (banked first), which is a deliberate admin action, not automatic.
- **Phase 1 itself:** revert the commit and bump `ENGINE_VERSION` again (the reverted deal is a different reducer). In-flight runs bank once more.

## Risks

- **Balance drift.** It's easy to make the game easier or harder by accident. The preview is the guard; don't ship Phase 4 without Phase 3.
- **Wording out of step with the rule.** A label like "Make 3 tools" on a `kind: tool, need: 2` template. Placeholders (`{need}`, `{target}`) instead of typed numbers prevent most of it.
- **Theme edits after publishing.** A template targeting an item later removed from a theme stops being dealt there (the deal skips unreachable targets, as today) rather than breaking runs. The admin page flags it.
- **Leaderboard fairness.** Scores across catalogue versions aren't strictly comparable. Small tuning is fine; a big change to rewards is a reason to start a new score season (`SCORE_SEASON`, T-0459).
- **The app's own labels.** Until every installed app reads the server label (Phase 1 OTA), an old app shows its own wording for known types and needs a fallback ("Mission") for any new one.

## Open decisions

1. Can a template target a single item, or only kinds and "makeable"? (Single items are fun for events but go stale as the KB changes.)
2. Do dailies ever get missions? (Today missions are endless only.)
3. Who can publish: any admin, or only the owner?
4. Should a big publish start a new score season automatically, or by hand?
5. Expose the variety knobs (`ROOT_KIND_WEIGHT` and friends) as catalogue settings, or keep them code?
