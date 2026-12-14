# Combine on the phone: device prediction

Status: live (12 Dec 2026, T-0647). Replaces T-0645's whole-theme download (decision C94 in the port runbook, §16).

## Why

Each Combine move used to wait for a round trip: 200–300 ms from a phone in Perth to the Singapore servers, measured in production. That's 55–100 ms of server time plus 130–200 ms of mobile network. Every drop shimmered, and the fuse, arcs and ship played late. Players found it unplayable.

T-0645 fixed the speed by sending the phone the whole theme and the run's seed, which exposed every recipe and let a player simulate a run ahead of time. This design keeps the speed and sends neither.

## The idea in one line

The phone predicts each move with the server's own reducer, using only the recipes within reach of the tiles in play. The server still deals, makes every random choice and keeps the record.

## Who holds what

| | Server | Phone |
| --- | --- | --- |
| Run state | The record, in `combine_runs` | A copy with the rng blinded (`redactState`) |
| Seed and rng | Yes | Never: the rng is `{ rs: 0, blind: true }`, in the undo snapshot too |
| Recipes | The whole theme | The **kit**: recipes whose ingredients are all within reach of the board, tray, hold and an open picker, up to `KIT_DEPTH` (3) chain steps out, plus the items they name |
| Deals, the next mission, game over, helper grants, picker order, auto-picked alternatives | Decides | Waits for the answer |
| Combines, chains, points, ship, crumble, mission progress, discoveries, picker opening, undo, the drop-target glow | Decides (the record) | Predicts and shows at once |

The code is in `packages/core/src/combine/engine/kit.ts` (kit, redaction, diffs, comparison) and `rng.ts` (`BlindRngError`). The app side is `apps/app/src/screens/combine/predictor.ts`, wired in `use-combine-run.ts`. The server side is `GET` and `POST /api/combine/runs/[id]/move` with `?predict=1` or `predict: true`.

## A move, step by step

1. **Load.** `GET /move?predict=1` returns the usual thin view plus `pstate` (the blinded state), `kit` (the whole kit for this board), `scopeKnown` and the theme meta.
2. **Drop.** The phone runs `reduce(pstate, kitBundle(kit), action)`, then shows the result and plays its animations at once.
   - On a blind rng, the reducer skips the deal, the new-mission draw and the game-over check.
   - Any other random draw throws `BlindRngError`, and that move takes the waiting path (step 5).
3. **Send.** Predicted moves go to `POST /move { seq, action, predict: true }` in order, one at a time, in the background. They keep sending after the board closes, and a reopened board waits for them.
4. **Answer.** The server's answer brings:
   - `pdiff`, the blinded state's change. An undo snapshot that's just the previous state is sent as `"prev"`.
   - `kit`, only the new recipes and items, each recipe with `ix`, its place in the theme's order.
   - The usual events, items and affordances.

   The phone applies `pdiff` to its copy and checks the answer with `sameVisibleEvents`:
   - **As predicted:** it quietly takes the server's state. The dealt tray appears, and a game over plays if one came.
   - **Different:** the server's state stands, its version of the move plays, and any later predictions are dropped. This happens on a chain deeper than the kit. (An admin or KB edit mid-run no longer causes it: since T-0767 the kit comes from the run's pinned bundle, the one it started on, so the content under a run never changes.)
5. **Waiting path.** About 2% of moves can't be predicted: a level-up (random helper grants), an auto-picked alternative, a "?" picked before the server's order arrived, plus swap, wipe, hint, pull and finish. These wait for earlier predicted moves to be answered, then go as one request with the waiting shimmer, exactly as before T-0645.

The item card, the collection book and finishing a run all wait until every predicted move has had its answer, because they read the server's state.

## Invariants (break these and predictions go wrong)

- **A blind rng only changes behaviour on the phone.** `rng.blind` is never set on a server state, so server play is byte-identical. The recorded-run fixtures guard this.
- **Recipe order.** The engine takes the first match, biggest first, in `bundle.recipes` order. Kit recipes carry `ix`, and `kitBundle` sorts by it before building the indices. Don't send kit recipes without `ix`.
- **The kit is complete for direct matches.** Every recipe whose ingredients are all in play is in the kit, so a drop never "misses" a recipe. Only chain steps deeper than `KIT_DEPTH` can be missed, and the server's answer corrects that.
- **Any engine change ships an app update in the same change.** The phone runs the engine. An app on an older engine predicts wrongly until it updates. That's correct, because the server's answers are adopted, but it looks janky.

## Numbers (from `src/combine/__tests__/predict-kit.test.ts` over the recorded runs)

- 98% of predictable moves are predicted, and every one plays out exactly as the server's did.
- The kit for one board holds about 7% of the theme's recipes. What a phone collects over a long run averages about 25%: every recipe its boards came within reach of.
- No deals run on the phone. Dealing was the slow part (40–135 ms without a JIT), so predictions take a few milliseconds.

## Tests

- `src/combine/__tests__/predict-kit.test.ts` replays every recorded move as the phone would: its copy kept only from wire diffs, predicted from the collected kit. Every prediction must either refuse or match, and the copy must equal the server's blinded state after every move.
- `src/contract/__tests__/combine-runs.contract.test.ts` ("the app predicts moves") plays 30 predicted moves against the running server and checks each against its answer. It also checks that the rng is blind and that every kit recipe's ingredients are kit items.
- `src/combine/__tests__/run-fixtures.test.ts` confirms server play is unchanged.

## Diagnosing

- In a dev build, `[combine]` logs show `predicted <action> <ms>`, `answer seq …`, and `prediction differed from the server` when an answer was adopted over a prediction.
- A run that keeps differing points to an app on an older engine. Check the app's update against `/api/version`'s `engineVersion` and `engineRevision`.

## Still to do

- Remove `POST /runs/[id]/moves` and its contract once no phone runs the T-0645 update. Only that update sends it; it's kept so those runs can still bank.
- The tutorial still waits for the server on every step (`POST /api/combine/tutorial`). It could predict the same way.
- T-0646 (dealer speed) now only affects the server.
- What the phone collects is still a real slice of the theme. If that matters before lifting stealth (`12_12_2026-LIFT-STEALTH.md`), `KIT_DEPTH` can drop to 1 or 2. That predicts fewer chains; measure it with the prediction test.
