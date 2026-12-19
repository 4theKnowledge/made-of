/**
 * The Combine engine: a pure reducer over game state.
 *
 * The engine takes a state and an action, returns the next state plus a
 * list of events the UI/audio layer can animate. No DOM, no timers, no
 * randomness outside the state's `rng` — this is what lets saved games
 * resume exactly and the daily game be identical across players.
 *
 * The prototype's imperative async flow (cbPlace → cbResolve → cbAbsorb →
 * cbAfterMove) is flattened into straight-line state transitions. The one
 * place that needed asyncness — the "pick what to make" prompt — becomes a
 * `choosing` state the engine stops at, resumable by a `choose(k)` action.
 *
 * Blueprints and resting sources are intentionally omitted; they were
 * tried in an earlier design and removed.
 */

import {
  chapterIndex,
  chapterThreshold,
  effectiveCrumbleTtl,
  helperMilestoneIndex,
} from "./progression";
import {
  allMatchesAt,
  allMatchesOn,
  edgeNeighbours,
  matchAt,
  matchOn,
  playsInOne,
  playsInTwo,
  type Board,
  type MatchResult,
} from "./match";
import { applyDealerWeightHook, dealTray, type NoveltyClock } from "./deal";
import { reachFrom, runHave } from "./reach";
import { BlindRngError, dailySeed, freshEndlessSeed, makeRng, pick, rand, pickWeighted, shuffle, type RngState } from "./rng";
import {
  MISSION_SLOTS,
  MISSIONS_PER_LEVEL,
  ROOT_KIND_WEIGHT,
  ROOT_KINDS,
  CHALLENGE_CRUMBLE,
  START_LEVEL_EVERY,
  START_LIVES,
  advanceMission,
  isChallengeLevel,
  drawMission,
  pickFocus,
  missionTargets,
  type Mission,
} from "./missions";
import type { ThemeBundle } from "./bundle";
import type { CombineRecipe, Mode, ThemeKey } from "../types";
import { TIER_VALUE } from "../../taxonomy";

/* ========================================================================
 * State + actions
 * ====================================================================== */

/** Repeat-make score decay (T-0457, endless only). A recipe output made
 *  `n` times already this run scores `REPEAT_SCORE[min(n, last)]` of its
 *  normal points, so grinding known recipes stops paying. */
const REPEAT_SCORE = [1, 1, 1, 0.5, 0.5, 0.5, 0.25] as const;
/** Bonus per tier point for the first make of an item this run (T-0457,
 *  endless only). Run-relative on purpose (T-0466): a bonus for items new
 *  to the lifetime collection dried up as the collection grew, so a
 *  returning player could never match their early scores. */
const NEW_FIND_BONUS = 60;
/** Points per combine, per tier point (before chain, size and repeats). */
const COMBINE_POINTS = 20;
/** A combine's points rise this much per ingredient over two. */
const EXTRA_INGREDIENT = 0.5;
/** Shipping a finished thing: points per tier point, times the chain step. */
const SHIP_POINTS = 40;
/** A close call (the board was full and the combine freed cells): per cell freed past the first. */
const RESCUE_POINTS = 60;
/** A level up pays this times the new level. */
const LEVEL_POINTS = 100;
/** A mission streak (T-0722): each mission already in the streak adds
 *  this share of a finished mission's reward… */
export const STREAK_STEP = 0.1;
/** …counting at most this many (so at most +100%). */
export const STREAK_MAX = 10;
/** Level-up reward choice (T-0720): "more time" adds this many turns to
 *  every mission on show. Rewards come only after a challenge level
 *  (T-0742), so each is about three times what a per-level one was. */
export const REWARD_TURNS = 30;
/** Helper (and redraw) charges a reward gives, up to HELPER_CAP. */
export const REWARD_HELPERS = 4;
/** A points reward pays this many level-ups' worth of points. */
export const REWARD_POINTS_LEVELS = 3;
/** Redraw charges an endless missions game starts with (T-0725). */
export const REDRAW_START = 1;

/**
 * The scoring rules as numbers (T-0716), for How to play: it shows the
 * same values the reducer uses, so the explanation can't drift.
 */
export const SCORE_RULES = {
  move: 1,
  combine: COMBINE_POINTS,
  extraIngredient: EXTRA_INGREDIENT,
  firstMake: NEW_FIND_BONUS,
  ship: SHIP_POINTS,
  rescue: RESCUE_POINTS,
  level: LEVEL_POINTS,
  repeat: REPEAT_SCORE,
  streakStep: STREAK_STEP,
  streakMax: STREAK_MAX,
} as const;

/** The streak bonus on a mission worth `reward` with `streak` missions
 *  already done in a row (T-0722). Rounded to 10. */
export function streakBonus(reward: number, streak: number): number {
  return Math.round((reward * STREAK_STEP * Math.min(Math.max(0, streak), STREAK_MAX)) / 10) * 10;
}

/** Where a game's points came from (T-0716, `GameState.scoreBy`). */
export type ScoreSource = "moves" | "combines" | "firsts" | "ships" | "rescues" | "missions" | "streaks" | "levels";

/** Add points to the score and to its source's tally. The tally is
 *  recorded only (never read for play), so it needed no ENGINE_VERSION bump. */
function earn(state: GameState, source: ScoreSource, points: number): void {
  if (!points) return;
  state.score += points;
  const by = (state.scoreBy ??= {});
  by[source] = (by[source] ?? 0) + points;
}

/** Repeat multiplier for an output already made `n` times this run. */
export function repeatScoreFactor(n: number): number {
  return REPEAT_SCORE[Math.min(Math.max(0, n), REPEAT_SCORE.length - 1)];
}


/**
 * Pinned reducer version. Stamped onto every server run at `/start` and
 * verified on every `/checkpoint` / `/finish` replay. A mismatch means
 * the stored run was created under a different reducer than the one
 * running now, and replaying would silently re-score the player's run —
 * see T-0195.
 *
 * **Bump this whenever you change** any file under `src/combine/` that
 * affects state transitions or scoring: this file, `deal.ts`,
 * `match.ts`, `progression.ts`, `data.ts`. The server rejects mismatched
 * runs with a 409 so clients drop local state and start fresh.
 *
 * It is fine (and expected) to skip bumping for pure refactors that
 * leave the reducer's output-for-input identical.
 */
export const ENGINE_VERSION = 22;

/**
 * Combine engine changes come in two kinds (CLAUDE.md):
 *
 * - **Breaking** changes bump `ENGINE_VERSION` above: anything that changes
 *   scoring, RNG draws, dealer bias, recipe resolution, legal moves or any
 *   state the reducer reads to play. Runs on the old version are ended.
 * - **Additive** changes raise `ENGINE_REVISION`: a field the reducer records
 *   but never reads for play. It's optional, older states load without it,
 *   and a run replays identically with it stripped, so in-flight runs carry
 *   on. Informational only: stamped on finished-run results as
 *   `engineRevision`; nothing is gated on it.
 *
 * Revisions: 1 = T-0580, `historyLevel` (the level each history item was
 * first had at). 2 = T-0692, `historyTurn` (the turn it was first had on).
 * 3 = T-0716, `scoreBy` (points by source). 4 = T-0723, `startLevel`
 * (a head start's level) and the `startLevel` new-game option. Engine 22
 * (T-0839, a breaking bump) reads `startLevel` for play and adds `focus`
 * and `focusHistory`, so those are not additive.
 */
export const ENGINE_REVISION = 4;

export { SCORE_SEASON } from "./score-season";

/** Starting-board tiles for a daily run (T-0391). Other modes seed 5
 *  (4 on smaller boards). */
export const DAILY_STARTERS = 6;

/** Baseline hold-zone capacity at chapter 0. */
const HOLD_CAPACITY_BASE = 2;
/** Each chapter adds this many hold slots. */
const HOLD_CAPACITY_STEP = 2;
/** Ceiling so the hold zone can't swallow the board in late chapters. */
const HOLD_CAPACITY_MAX = 16;

/** Hold-zone capacity at a given 0-based chapter. Linear with a ceiling —
 *  chapter 0 starts at BASE, each chapter adds STEP, clamped at MAX.
 *  Chapters are open-ended (log-scaled discovery thresholds) so a formula
 *  is more honest than a lookup table that would run out of entries. */
export function holdCapacity(chapter: number): number {
  return Math.min(
    HOLD_CAPACITY_MAX,
    HOLD_CAPACITY_BASE + HOLD_CAPACITY_STEP * Math.max(0, chapter),
  );
}

/** Make-count EMA decay (T-0361). Applied once per `afterMove` to every
 *  entry of `state.madeCountsEma`. At 0.95 per move, an item made 15×
 *  decays to ~5.4 after 20 idle moves (penalty weight 0.31 → 0.55), so
 *  an over-made ingredient gradually rejoins the pool. Tuned so fresh
 *  makes still dominate the signal while stale ones don't permanently
 *  block the ingredient. */
const MAKE_COUNT_DECAY = 0.95;
/** Entries below this are deleted during the decay pass to keep the map
 *  small and avoid unbounded growth across long runs. 0.01 ≈ 90 moves
 *  of decay from a single make; functionally zero weight impact. */
const MAKE_COUNT_EMA_EPS = 0.01;

/** A crumble counter for cell `i`: counts moves of inactivity since the
 *  tile was last touched. Reset implicitly when the cell's tile changes. */
export interface CrumbleCounter {
  /** The tile id this count is for. If the tile at `i` changes, the counter
   *  resets. */
  id: string;
  n: number;
  /** Locked warning countdown. Once a tile enters the final 3 ticks of its
   *  TTL (computed against occupancy at that moment) this counts down by 1
   *  per move regardless of later occupancy changes, so the player's
   *  displayed "turns left" can't jump. Tile crumbles when this hits 0. */
  warn?: number;
}

/** A pending "which output?" prompt. The engine stops here and the UI must
 *  send a `choose(k)` action to resume. */
export interface ChoosingState {
  /** Alternative outputs for the matched ingredient set. */
  options: CombineRecipe[];
  /** Cells involved in the match (the whole group). */
  cells: number[];
  /** Chain multiplier at the time the group formed. */
  mult: number;
  /** When true, the picker may be dismissed with `cancel-choice` and the
   *  mutations that opened it are rolled back via `lastSnapshot`. Set for
   *  the promote action (the source tile isn't consumed until the player
   *  commits). Combine/place/drop-on/move leave this false: those paths
   *  have already consumed the tray tile or moved the board tile, so
   *  cancelling cleanly is non-trivial and the player must commit. */
  cancellable?: boolean;
  /** Device prediction only (T-0647): the "?" options aren't in the
   *  server's (shuffled) order yet. Never set on a server run. */
  blindOrder?: true;
  /** T-0270. Shape of the picker.
   *  - 'outputs' (default): classic picker. One ingredient set, multiple
   *    output alternatives. `cells` is the shared ingredient group.
   *  - 'ingredients': the dropped/placed tile could satisfy more than one
   *    *distinct* ingredient set. Each option in `options` is one
   *    representative recipe for its ingredient set, and the matching
   *    cells for each option live in `optionCells[i]`. Picking resolves
   *    that ingredient set, and if it has multiple output alternatives
   *    chains into a second ('outputs') picker. */
  kind?: "outputs" | "ingredients";
  /** Per-option cell groups for `kind='ingredients'`. Same length and
   *  order as `options`. Absent for the classic output picker. */
  optionCells?: number[][];
}

export interface GameState {
  theme: ThemeKey;
  /** Play mode: endless, daily or the tutorial, on the same reducer paths. */
  mode: Mode;
  daily: string | null;
  n: number;
  rng: RngState;
  board: Board;
  tray: Array<string | null>;
  score: number;
  made: number;
  longest: number;
  /** Items first-found during this game. */
  found: string[];
  /** How many times each output has been made this run. Powers the
   *  on-board history tray, which shows every make with a ×N count rather
   *  than only terminal items shipped to the shelf. */
  madeCounts: Record<string, number>;
  /** Decayed make-counts used by the dealer penalty (T-0361). Same keys
   *  as `madeCounts` but values are floats: incremented by 1 on each make
   *  and multiplicatively decayed by `MAKE_COUNT_DECAY` on every
   *  `afterMove` tick. Separated from `madeCounts` so the UI's integer
   *  "×N" display is preserved while the dealer sees a freshness-aware
   *  signal — an item over-made 20 moves ago rejoins the pool as newer
   *  recipes make it needed again. Entries below 0.01 are deleted to
   *  keep the map small. */
  madeCountsEma: Record<string, number>;
  /** Ring buffer of recent make outputs, newest first (T-0361). Capped at
   *  8 entries by `finishResolve`. Read by the dealer to block recently-
   *  used ingredients from the next tray, breaking "made X → dealt X's
   *  ingredients → made X again" loops. */
  recentMakes: string[];
  /** The ingredient list the player actually used the first time they
   *  made each output this run. Lets the info card show "How you made it"
   *  with the right recipe when an item has multiple valid recipes
   *  (e.g. window = glass+wood OR glass+aluminium). */
  howMade: Record<string, string[]>;
  /** 1-based chapter index the player was in when each item was first
   *  discovered. Written once per item on first-find before `state.found`
   *  is appended, so a Chapter-1 discovery lands at `1` even though it
   *  pushes `found.length` to the Chapter-2 threshold. Missing entries
   *  are treated as Chapter 0 — graceful fallback. */
  discoveredAtChapter: Record<string, number>;
  swaps: number;
  clears: number;
  hints: number;
  mv: number;
  shore: number;
  /** Pluck-to-hold charges. Each use lifts one on-board tile into the
   *  first empty hold slot. Scales like the other helpers via
   *  `helperGrants`. */
  pluck: number;
  /** History-pull charges (T-0393). Each use copies one history item into
   *  the first empty hold slot and counts as a turn. Granted like swap. */
  pulls: number;
  /** Everything this run has had (T-0393): starters, every tile dealt or
   *  on the board, and every item made, in first-seen order. Doubles as
   *  the run's history strip (T-0394). Terminal items are listed (they're
   *  history) but can't be pulled. Run-local. Was `pantry` before the rename; states saved
   *  under the old key are read through `upgradeState`. */
  history: string[];
  /** History id → the level (chapter + 1) the run was on when the id first
   *  joined `history` (T-0580). Set once; a repeat never changes it. Feeds
   *  History's Level sort. Optional and never read by the reducer, so it
   *  needed no ENGINE_VERSION bump; states saved before it have none, and
   *  items they had before the deploy simply carry no level. */
  historyLevel?: Record<string, number>;
  /** History id → `moves` when the id first joined `history` (T-0692): 0
   *  for the starting tiles. Set once, like `historyLevel`, and never read
   *  by the reducer. Recorded for History's Newest groups, which were
   *  dropped for a plain most-recent-first list (T-0701); kept as a cheap
   *  record. Optional: states saved before it have none. */
  historyTurn?: Record<string, number>;
  /** Points by where they came from (T-0716): every score change adds to
   *  its source, so the sources sum to `score` for a game started since.
   *  Recorded only, never read by the reducer. Optional: states saved
   *  before it have none, and their earlier points have no source. */
  scoreBy?: Partial<Record<ScoreSource, number>>;
  over: boolean;
  newBest: boolean;
  moves: number;
  shelf: string[];
  /** Held tiles. Length is the current chapter's capacity (see
   *  `holdCapacity`). Commit-until-used: a stored tile only leaves by
   *  being placed on the board or combined/moved. */
  hold: Array<string | null>;
  /** 0-based chapter index. Advances each time cumulative discoveries
   *  cross the next `chapterThreshold`. Drives hold capacity growth and
   *  helper grants' progression weight. */
  chapter: number;
  /** Per-cell crumble counters. Null means useful / no counter. */
  crumb: Array<CrumbleCounter | null>;
  /** Per-cell shore flag. A shored tile is exempt from crumble for as long
   *  as it stays in that cell (combine, move, clear, or a new placement
   *  on top of it all clear the flag). */
  shored: boolean[];
  closeCalls: number;
  /** Short memory of recently-dealt trays as sorted multisets, newest first.
   *  Lets the dealer detect "the user keeps getting the same tray". */
  recentTrays: string[][];
  /** Non-null while the engine is waiting for the player to pick an
   *  output. */
  choosing: ChoosingState | null;
  /** Undo charges remaining this run. Rewinds the last board-modifying
   *  action (`place` / `drop-on` / `move`), but only if that action did
   *  not unlock a new discovery — that keeps the daily collection
   *  scope safe from unlock-then-undo gaming (see CLAUDE.md on daily
   *  isolation). Not serialised: undo is session-only. */
  undos: number;
  /** Snapshot taken right before the last board-modifying action, or
   *  null when there's nothing to undo (fresh game, after a discovery,
   *  after undo has already fired). Not serialised. */
  lastSnapshot: GameState | null;
  /** Admin-only testing mode. Skips helper counters, enables the debug
   *  actions below, and short-circuits saving so a debug session doesn't
   *  overwrite the real endless save. Session-only — never persisted.
   *  Gated UI-side: the panel only mounts when the server says the user
   *  is admin, so the reducer trusting this flag is fine. */
  debug: boolean;
  /** Per-day find-list for daily manifest runs (T-0241). Frozen on the
   *  state at `newGame` time from `DailyPayload.manifest`. Null for
   *  endless / manifest-less dailies (the last only exists during
   *  the T-0241 → T-0242 interlude before the solver fills payloads).
   *  Order is payload-stable so the UI renders consistently across
   *  surfaces. */
  manifest: string[] | null;
  /** Subset of `manifest` the player has discovered so far, preserved in
   *  manifest order (not find order). Denormalised from `found` for an
   *  O(1) win check and so the UI never has to recompute the intersection
   *  per render. Empty for null-manifest runs. */
  manifestFound: string[];
  /** Dealer weight multiplier for tiles that are direct partners of
   *  unfound manifest items (T-0245). Frozen from
   *  `DailyPayload.config.manifest.partnerBias` at `newGame`; 0 disables
   *  the bias (also the implicit value for null-manifest runs). Only the
   *  dealer reads this; UI doesn't surface it. */
  manifestPartnerBias: number;
  /** Daily bonus items (T-0383): optional, harder finds. Not needed to
   *  win and worth no points; the leaderboard ranks them after core
   *  turns (T-0385). Frozen at `newGame` from
   *  `DailyPayload.bonus`; null when the day has none (and for every
   *  non-daily run). */
  bonus: string[] | null;
  /** Subset of `bonus` found so far, in bonus order. */
  bonusFound: string[];
  /** Daily starting-board tiles (T-0391), sampled uniformly from every
   *  non-terminal item. The dealer treats them as known so their partners
   *  get dealt. Empty for other modes. */
  starters: string[];
  /** `moves` at the moment every core manifest item was found, or null
   *  while the core is incomplete. With a bonus row the run continues
   *  after the core, so the leaderboard ranks speed on this, not on
   *  total moves. */
  coreTurns: number | null;
  /** The initial seed this run started with. Daily runs only — endless
   *  leave this null. Stamped onto saves so a resume after admin reset-today
   *  can detect the seed mismatch and drop the stale save. */
  initialSeed: number | null;
  /** Scripted dealer queue (tutorial mode only). When present and non-empty,
   *  `dealTray` shifts from the front of this array to fill tray slots and
   *  skips every reachability / playsInOne heuristic. Not serialised —
   *  tutorial runs never hit any save slot, so persistence isn't needed. */
  scripted?: string[];
  /** Endless lifetime collection at run start, limited to this theme's
   *  items (T-0457). Frozen for the run so the server replay matches.
   *  Empty for anonymous players and for other modes. */
  lifetimeKnown: string[];
  /** Novelty dealer clock (T-0457). Non-null turns the novelty dealer
   *  and novelty scoring on (endless only); null for other modes and for
   *  runs started before ENGINE_VERSION 13. */
  novelty: NoveltyClock | null;
  /** Endless missions on show (T-0458). Null = missions off (other modes,
   *  older runs): the run uses discovery-count chapters instead. */
  missions: Mission[] | null;
  /** Missions finished this run. */
  missionsDone: number;
  /** Missions finished since the last level up. */
  levelProgress: number;
  /** Next mission id. */
  nextMissionId: number;
  /** Lives left (T-0459). Null = no deadlines (missions without lives,
   *  or other modes). Zero ends the run. */
  lives: number | null;
  /** Finished and missed missions this run, oldest first, capped
   *  (T-0459). Drives the Journey sheet. */
  missionLog: MissionLogEntry[];
  /** Missions finished in a row since the last miss (T-0722). Missing = 0. */
  missionStreak?: number;
  /** Level-up rewards on offer (T-0720): the player takes one with
   *  `pick-reward`. Null or missing = nothing to pick. Replaced, never
   *  mutated, so clones can share it. */
  levelReward?: LevelReward[] | null;
  /** Redraw charges (T-0725): trade a mission card for a new one. Endless
   *  missions games only; missing = 0. */
  redraws?: number;
  /** The level a head-start game began at (T-0723), 1-based. Missing = 1.
   *  Since T-0839 the reducer reads it: a head start's missions draw on the
   *  lifetime collection, and pay counts levels climbed from it. */
  startLevel?: number;
  /** The level's focus, a kind or sub-kind code its cards lean to (T-0839).
   *  Null on a challenge level or when nothing qualifies. */
  focus?: string | null;
  /** The last two focuses, so a level rarely repeats one (T-0839). */
  focusHistory?: string[];
}

/** One level-up reward on offer (T-0720). */
export type LevelReward =
  | { kind: "helpers"; helper: keyof HelperGrants; n: number }
  | { kind: "time"; turns: number }
  | { kind: "points"; points: number }
  | { kind: "life" }
  /** Redraw charges (T-0725). */
  | { kind: "redraw"; n: number };

/** One line of the run's mission history. */
export interface MissionLogEntry {
  kind: Mission["kind"];
  target: string | null;
  need: number;
  /** True if finished, false if it ran out of turns. */
  ok: boolean;
  /** `state.moves` when it ended. */
  at: number;
}

const MISSION_LOG_MAX = 40;

function logMission(state: GameState, m: Mission, ok: boolean): void {
  state.missionLog.push({ kind: m.kind, target: m.target, need: m.need, ok, at: state.moves });
  if (state.missionLog.length > MISSION_LOG_MAX) state.missionLog.splice(0, state.missionLog.length - MISSION_LOG_MAX);
}

/* Events — fire-and-forget notifications for the UI/audio layer. */
export type Event =
  | { type: "placed"; at: number; tile: string }
  | { type: "nope"; at: number }
  | {
      type: "combine";
      cells: number[];
      /** Ingredient tile ids in the same order as `cells`. The UI uses these
       *  to overlay the ingredients during the fuse pulse, since the engine
       *  has already consumed them by the time the UI applies this state. */
      inputs: string[];
      /** Sorted-ingredient signature (`sort(recipe.all).join("+")`) — the
       *  same key `bundle.sameIngredients` and DetailCard dedupe on. Routed
       *  through so mastery recording can tag the discovery with the exact
       *  variant used without re-sorting. */
      inputSignature: string;
      /** Cell the output tile landed on. */
      at: number;
      out: string;
      pts: number;
      mult: number;
      close: number;
    }
  | { type: "shipped"; at: number; out: string; bonus: number }
  | { type: "chapter-up"; chapter: number; sample: string[]; grants: HelperGrants }
  | { type: "crumble"; cells: number[] }
  | { type: "hold-crumble"; slots: number[]; tiles: string[] }
  | { type: "discovery"; out: string; recipe: string[]; recipeId: string }
  | { type: "dealt" }
  /** The board was wiped (T-0564). `spent` is the helper charges it cost
   *  (every one the player held). */
  | { type: "wipe"; spent: number }
  /** Daily core list complete but bonus items remain (T-0383). The run
   *  carries on; the player can keep going or bank with `finish`. */
  | { type: "core-complete"; turns: number }
  | { type: "bonus-found"; out: string }
  /** An endless mission finished (T-0458). `next` replaced it. `streak`
   *  counts this one; `bonus` is its streak bonus (T-0722). */
  | { type: "mission-done"; mission: Mission; next: Mission | null; streak: number; bonus: number }
  /** A level-up reward taken (T-0720). */
  | { type: "reward"; reward: LevelReward }
  /** A challenge level began (T-0724): `mission` is its one card. */
  | { type: "challenge"; mission: Mission }
  /** A mission card traded for a new one (T-0725). */
  | { type: "redraw"; old: Mission; next: Mission }
  /** A mission ran out of turns and cost a life (T-0459). */
  | { type: "mission-failed"; mission: Mission; next: Mission | null; lives: number }
  | { type: "over" };

/** Tile source for placement actions. */
export type TileSource = "tray" | "hold";

export type Action =
  | { type: "new-game"; theme: ThemeKey; mode: Mode; daily: string | null; size: number; seed?: number; manifest?: string[] | null; manifestPartnerBias?: number | null; bonus?: string[] | null }
  | { type: "place"; slot: number; cell: number; source?: TileSource }
  | { type: "drop-on"; slot: number; cell: number; source?: TileSource }
  | { type: "choose"; outputIndex: number }
  | { type: "cancel-choice" }
  | { type: "swap" }
  | { type: "clear"; cell: number }
  | { type: "hint" }
  | { type: "move"; from: number; to: number }
  | { type: "promote"; cell: number }
  | { type: "shore"; cell: number }
  | { type: "unshore"; cell: number }
  | { type: "hold"; slot: number }
  | { type: "pluck-hold"; cell: number }
  /** Copy a history item into the first empty hold slot (T-0393). */
  | { type: "pull"; item: string }
  | { type: "wipe-board" }
  /** Take level-up reward `index` (T-0720). */
  | { type: "pick-reward"; index: number }
  /** Trade mission card `index` for a new one, for a redraw charge (T-0725). */
  | { type: "redraw-mission"; index: number }
  | { type: "finish" }
  | { type: "undo" }
  // Debug actions (admin-only). The toggle flips `state.debug`; the others
  // are no-ops unless `state.debug` is already true. UI mounting is gated
  // on an admin session check so these never surface to normal players.
  | { type: "debug-toggle" }
  | { type: "debug-deal"; slot: number; tile: string }
  | { type: "debug-set-chapter"; chapter: number }
  | { type: "debug-toggle-over" };

export interface ReduceResult {
  state: GameState;
  events: Event[];
}

/* ========================================================================
 * Internal helpers
 * ====================================================================== */

function cloneBoard(b: Board): Board {
  return b.slice();
}
function cloneTray(t: Array<string | null>): Array<string | null> {
  return t.slice();
}
function cloneCrumb(c: Array<CrumbleCounter | null>): Array<CrumbleCounter | null> {
  return c.map((x) => (x ? { ...x } : null));
}
/** Collapse null gaps in the hold array to the right, preserving relative
 *  order of held tiles. Total length (= capacity) is unchanged. Called after
 *  the player drags a tile *out* of hold, so the remaining tiles reflow left
 *  and the empty slots sit at the end. Crumble (`afterMove`) leaves gaps in
 *  place on purpose and doesn't call this. */
function compactHold(hold: Array<string | null>): void {
  const kept = hold.filter((v) => v != null);
  for (let i = 0; i < hold.length; i++) hold[i] = i < kept.length ? kept[i] : null;
}
/** Bring a state saved by an older build up to the current shape.
 *  Today that's only the `pantry` → `history` rename: runs stored in
 *  Postgres or localStorage before it carry the old key. Safe to call on
 *  a current state (returns it unchanged). */
export function upgradeState<T extends GameState | null | undefined>(s: T): T {
  if (!s || typeof s !== "object") return s;
  const legacy = (s as unknown as { pantry?: unknown }).pantry;
  if (Array.isArray(s.history) || !Array.isArray(legacy)) return s;
  const { pantry: _drop, ...rest } = s as unknown as Record<string, unknown>;
  void _drop;
  return { ...rest, history: legacy as string[] } as unknown as T;
}

function cloneState(prev: GameState): GameState {
  const s = upgradeState(prev);
  return {
    ...s,
    rng: { ...s.rng },
    board: cloneBoard(s.board),
    tray: cloneTray(s.tray),
    found: [...s.found],
    madeCounts: { ...s.madeCounts },
    madeCountsEma: { ...s.madeCountsEma },
    recentMakes: [...s.recentMakes],
    howMade: { ...s.howMade },
    discoveredAtChapter: { ...s.discoveredAtChapter },
    shelf: [...s.shelf],
    history: s.history ? [...s.history] : [],
    ...(s.historyLevel ? { historyLevel: { ...s.historyLevel } } : {}),
    ...(s.historyTurn ? { historyTurn: { ...s.historyTurn } } : {}),
    ...(s.scoreBy ? { scoreBy: { ...s.scoreBy } } : {}),
    pulls: s.pulls ?? 0,
    hold: s.hold.slice(),
    crumb: cloneCrumb(s.crumb),
    shored: s.shored.slice(),
    recentTrays: s.recentTrays.map((t) => t.slice()),
    choosing: s.choosing
      ? {
          options: [...s.choosing.options],
          cells: [...s.choosing.cells],
          mult: s.choosing.mult,
          cancellable: s.choosing.cancellable,
          kind: s.choosing.kind,
          optionCells: s.choosing.optionCells
            ? s.choosing.optionCells.map((c) => [...c])
            : undefined,
          ...(s.choosing.blindOrder ? { blindOrder: true as const } : {}),
        }
      : null,
    // Snapshots are frozen captures — pass the reference through. We
    // explicitly null their own `lastSnapshot` at capture time so this
    // never nests more than one level deep.
    lastSnapshot: s.lastSnapshot,
    // Manifest is frozen per-run; keep the reference stable so equality
    // checks (e.g. "same manifest since snapshot") stay cheap. Only
    // `manifestFound` ever changes and it's cloned as a fresh array.
    manifest: s.manifest,
    manifestFound: [...s.manifestFound],
    manifestPartnerBias: s.manifestPartnerBias,
    // Older saves predate T-0383; normalise so the reducer never sees
    // undefined.
    bonus: s.bonus ?? null,
    bonusFound: s.bonusFound ? [...s.bonusFound] : [],
    starters: s.starters ? [...s.starters] : [],
    coreTurns: s.coreTurns ?? null,
    scripted: s.scripted ? s.scripted.slice() : undefined,
    // Frozen per run, like `manifest`.
    lifetimeKnown: s.lifetimeKnown ?? [],
    novelty: s.novelty ? { ...s.novelty } : null,
    missions: s.missions ? s.missions.map((m) => ({ ...m })) : null,
    missionsDone: s.missionsDone ?? 0,
    levelProgress: s.levelProgress ?? 0,
    nextMissionId: s.nextMissionId ?? 1,
    lives: s.lives ?? null,
    missionLog: s.missionLog ? s.missionLog.map((e) => ({ ...e })) : [],
  };
}

/** Deep copy a state for the undo buffer. Flattens `lastSnapshot` to
 *  null so a captured snapshot can't itself be undone recursively. */
function snapshotState(s: GameState): GameState {
  const c = cloneState(s);
  c.lastSnapshot = null;
  return c;
}

/** How full is the board, in [0, 1]? */
function fullness(board: Board): number {
  return board.filter(Boolean).length / board.length;
}

/** Helper grants per chapter / milestone. Amounts grow with the player's
 *  progress (deeper chapters give richer grants) and are clamped to
 *  sensible floors/ceilings so no single grant swamps the game or
 *  leaves a new player helper-starved. */
export const HELPER_MIN = { mv: 2, swap: 1, clear: 1, hint: 1, shore: 1, pluck: 1, pull: 1 } as const;
export const HELPER_MAX = { mv: 8, swap: 5, clear: 3, hint: 4, shore: 4, pluck: 3, pull: 5 } as const;

/** 0-based chapter at which the wipe-board helper unlocks (players see
 *  "Level 3"). A wipe costs every helper charge in hand (T-0564) and needs
 *  at least one to pay with, so it can't be a free repeated escape. The
 *  level itself is kept. */
export const WIPE_UNLOCK_CHAPTER = 2;

/** Helper charges the player holds: everything a wipe spends (T-0564).
 *  Undo isn't counted: it's session-only and a wipe already clears the
 *  snapshot it would rewind to. */
export function helperCharges(state: GameState): number {
  return (
    state.mv +
    state.swaps +
    state.clears +
    state.hints +
    state.shore +
    state.pluck +
    state.pulls
  );
}

/** True when `wipe-board` would be accepted: Level 3 or later and at least
 *  one helper charge to pay with (T-0564). */
export function canWipe(state: GameState): boolean {
  return state.chapter >= WIPE_UNLOCK_CHAPTER && helperCharges(state) > 0;
}

/** In a missions game, no helper type (nor redraws) goes above this many
 *  charges (T-0466; 5 since rewards became rarer and bigger, T-0742). */
export const HELPER_CAP = 5;

/** GameState field for each helper grant key. */
const HELPER_FIELD = {
  mv: "mv",
  swap: "swaps",
  clear: "clears",
  hint: "hints",
  shore: "shore",
  pluck: "pluck",
  pull: "pulls",
} as const;

export type HelperGrants = {
  mv: number;
  swap: number;
  clear: number;
  hint: number;
  shore: number;
  pluck: number;
  pull: number;
};

/** Given a progression weight (chapter index, or milestone index for mid-
 *  chapter grants), return the amount of each helper to grant. Monotonic
 *  in `weight` up to HELPER_MAX; floors at HELPER_MIN so even a chapter-0
 *  grant gives the player a working toolkit. */
export function helperGrants(weight: number): HelperGrants {
  const grant = (k: keyof typeof HELPER_MIN) =>
    Math.min(HELPER_MAX[k], Math.max(HELPER_MIN[k], HELPER_MIN[k] + Math.floor(weight / 2)));
  return {
    mv: grant("mv"),
    swap: grant("swap"),
    clear: grant("clear"),
    hint: grant("hint"),
    shore: grant("shore"),
    pluck: grant("pluck"),
    pull: grant("pull"),
  };
}

function applyHelperGrants(state: GameState, g: HelperGrants): void {
  state.mv += g.mv;
  state.swaps += g.swap;
  state.clears += g.clear;
  state.hints += g.hint;
  state.shore += g.shore;
  state.pluck += g.pluck;
  state.pulls += g.pull;
}

/** The level-up rewards on offer (T-0720), drawn with the run RNG: always
 *  more of the lowest-held helper, then two of: another helper, more time
 *  on the missions on show, points, or a life when one is missing. */
function drawLevelRewards(state: GameState): LevelReward[] {
  const keys = Object.keys(HELPER_FIELD) as Array<keyof HelperGrants>;
  const open = keys.filter((k) => state[HELPER_FIELD[k]] < HELPER_CAP);
  const helperOf = (k: keyof HelperGrants): LevelReward => ({
    kind: "helpers",
    helper: k,
    n: Math.min(REWARD_HELPERS, HELPER_CAP - state[HELPER_FIELD[k]]),
  });
  const out: LevelReward[] = [];
  let rest = open;
  if (open.length) {
    const low = Math.min(...open.map((k) => state[HELPER_FIELD[k]]));
    const pool = open.filter((k) => state[HELPER_FIELD[k]] === low);
    const k = pool[Math.floor(rand(state.rng) * pool.length)];
    out.push(helperOf(k));
    rest = open.filter((x) => x !== k);
  }
  const extras: LevelReward[] = [];
  if (rest.length) extras.push(helperOf(rest[Math.floor(rand(state.rng) * rest.length)]));
  if (state.lives != null && state.missions?.some((m) => m.turns != null)) extras.push({ kind: "time", turns: REWARD_TURNS });
  extras.push({ kind: "points", points: REWARD_POINTS_LEVELS * LEVEL_POINTS * levelsClimbed(state) });
  if (state.lives != null && state.lives < START_LIVES) extras.push({ kind: "life" });
  const redraws = state.redraws ?? 0;
  if (state.missions && redraws < HELPER_CAP) extras.push({ kind: "redraw", n: Math.min(REWARD_HELPERS, HELPER_CAP - redraws) });
  while (out.length < 3 && extras.length) out.push(extras.splice(Math.floor(rand(state.rng) * extras.length), 1)[0]);
  return out;
}

/** Apply a level-up reward (T-0720). */
function takeReward(state: GameState, r: LevelReward, events: Event[]): void {
  if (r.kind === "helpers") {
    const f = HELPER_FIELD[r.helper];
    state[f] = Math.min(HELPER_CAP, state[f] + r.n);
  } else if (r.kind === "time") {
    for (const m of state.missions ?? []) if (m.turns != null) m.turns += r.turns;
  } else if (r.kind === "points") {
    earn(state, "levels", r.points);
  } else if (r.kind === "redraw") {
    state.redraws = Math.min(HELPER_CAP, (state.redraws ?? 0) + r.n);
  } else if (state.lives != null) {
    // T-0742: every life back.
    state.lives = START_LIVES;
  }
  state.levelReward = null;
  events.push({ type: "reward", reward: r });
}

/** Add every tile currently in play (tray, hold, board) plus everything
 *  found to the history, keeping first-seen order. Called after every
 *  state-changing reduce. */
function noteHistory(state: GameState, bundle: ThemeBundle): void {
  const have = new Set(state.history);
  const add = (x: string | null | undefined) => {
    if (!x || have.has(x) || !bundle.items.has(x)) return;
    have.add(x);
    state.history.push(x);
    (state.historyLevel ??= {})[x] ??= state.chapter + 1;
    (state.historyTurn ??= {})[x] ??= state.moves;
  };
  for (const x of state.starters) add(x);
  for (const x of state.tray) add(x);
  for (const x of state.hold) add(x);
  for (const x of state.board) add(x);
  for (const x of state.found) add(x);
}

/** Tier value for scoring. Falls back to M=2 for unknown tiers. */
function tierOf(bundle: ThemeBundle, id: string): number {
  const t = bundle.items.get(id)?.tier ?? "M";
  return TIER_VALUE[t] ?? 2;
}

/** All alternatives for a recipe's ingredient set (self included). */
function alternatives(bundle: ThemeBundle, r: CombineRecipe): CombineRecipe[] {
  const key = [...r.all].sort().join("+");
  return bundle.sameIngredients.get(key) ?? [r];
}

/** Order recipe-picker options so already-found outputs come first (in
 *  their natural `alternatives` order — stable, so a player who knows
 *  the right answer isn't punished) and unknown outputs are shuffled by
 *  the game RNG. Shuffling unknowns prevents muscle-memorising "the
 *  second ? is always wood", which would let the player game the
 *  picker. Using `state.rng` keeps daily puzzles identical across
 *  players. */
function orderChoosingOptions(
  state: GameState,
  options: readonly CombineRecipe[],
): { options: CombineRecipe[]; blindOrder?: true } {
  const foundSet = new Set(state.found);
  const found: CombineRecipe[] = [];
  const unknown: CombineRecipe[] = [];
  for (const r of options) (foundSet.has(r.out) ? found : unknown).push(r);
  // Predicted on the device (T-0647): the picker opens at once; the "?"
  // options look alike, so only picking one waits for the server's order.
  if (state.rng.blind && unknown.length > 1) return { options: [...found, ...unknown], blindOrder: true };
  return { options: [...found, ...shuffle(state.rng, unknown)] };
}

/* ========================================================================
 * Resolve: a match forms, consume ingredients, maybe chain again.
 * ====================================================================== */

/**
 * Run one combine, picking an output automatically (chain steps, dealer
 * auto-made starts). Mutates `state` in place; appends to `events`.
 *
 * If the match has multiple possible outputs AND this is the player's own
 * move (`mult === 1 && !auto`), returns `{ needsChoice: true }` so the
 * caller can set `state.choosing` and bail. The engine resumes on `choose`.
 */
function resolveMatch(
  state: GameState,
  bundle: ThemeBundle,
  seed: { recipe: CombineRecipe; cells: number[]; mult: number; auto: boolean },
  events: Event[],
): { needsChoice: boolean } {
  const alts = alternatives(bundle, seed.recipe);
  let recipe = seed.recipe;
  if (alts.length > 1) {
    if (!seed.auto && seed.mult === 1) {
      return { needsChoice: true };
    }
    // Auto-pick an unfound alternative if any, else any.
    const fresh = alts.filter((q) => !state.found.includes(q.out));
    const pool = fresh.length ? fresh : alts;
    recipe = pick(state.rng, pool) ?? recipe;
  }
  finishResolve(state, bundle, recipe, seed.cells, seed.mult, events);
  return { needsChoice: false };
}

/** T-0270. Open a kind='ingredients' picker when a placed/dropped tile
 *  could satisfy more than one distinct ingredient set at the same cell.
 *  Each option is one representative recipe per ingredient set; its
 *  cell group lives in `optionCells[i]`. Ordering follows
 *  `orderChoosingOptions` — known recipes first, unknowns shuffled by
 *  `state.rng` so daily layouts are consistent across players. */
function openIngredientsChoice(
  state: GameState,
  _bundle: ThemeBundle,
  seedCell: number,
  matches: MatchResult[],
  mult: number,
): void {
  const options = matches.map((m) => m.recipe);
  const { options: ordered, blindOrder } = orderChoosingOptions(state, options);
  const cellsByRecipe = new Map<CombineRecipe, number[]>();
  for (const m of matches) cellsByRecipe.set(m.recipe, m.cells);
  const optionCells = ordered.map((r) => cellsByRecipe.get(r) ?? [seedCell]);
  state.choosing = {
    options: ordered,
    cells: optionCells[0] ?? [seedCell],
    mult,
    kind: "ingredients",
    optionCells,
    ...(blindOrder ? { blindOrder } : {}),
  };
}

/** The non-choice tail of a resolve: consume cells, place the new tile,
 *  score, chain. */
function finishResolve(
  state: GameState,
  bundle: ThemeBundle,
  recipe: CombineRecipe,
  cells: number[],
  mult: number,
  events: Event[],
): void {
  const fullBefore = fullness(state.board);
  // Snapshot the ingredient tiles before we consume them; the UI uses these
  // to animate a brief fuse pulse on the input cells (which are already
  // nulled by the time the UI applies this state).
  const inputs = cells.map((j) => state.board[j] ?? "");
  // Every cell in the group is consumed (tools too — Combine does not keep
  // "made with" items). Clear any shore flags on the consumed cells.
  for (const j of cells) {
    state.board[j] = null;
    state.shored[j] = false;
  }

  // The new tile lands where it can keep combining if possible, else first.
  const spots = cells.slice();
  // Any newly-free neighbouring cell (for the "flow outward" fallback).
  const fallback = [...new Set(cells.flatMap((c) => edgeNeighbours(c, state.n)))].filter(
    (j) => !state.board[j] && !cells.includes(j),
  );
  const choice =
    spots.find((j) => matchAt(bundle, state.board, j, recipe.out, state.n)) ??
    spots[0] ??
    fallback[0];
  if (choice == null) return;
  state.board[choice] = recipe.out;
  state.made++;
  state.longest = Math.max(state.longest, mult);

  // Novelty scoring (T-0457, endless): repeats pay less, the first make
  // of an item this run pays a bonus on top (T-0466: run-relative).
  const repeat = state.novelty ? repeatScoreFactor(state.madeCounts[recipe.out] ?? 0) : 1;
  const runNew = state.novelty != null && !state.found.includes(recipe.out);
  const base = Math.round(
    COMBINE_POINTS * tierOf(bundle, recipe.out) * mult * (1 + EXTRA_INGREDIENT * (recipe.all.length - 2)) * repeat,
  );
  const firstPts = runNew ? NEW_FIND_BONUS * tierOf(bundle, recipe.out) : 0;
  const pts = base + firstPts;
  earn(state, "combines", base);
  earn(state, "firsts", firstPts);

  // Close call: the board was completely full the moment this combine
  // resolved, and the chain freed ≥1 cell. That's a genuine rescue — the
  // player's next tile had nowhere to land until this combine cleared space.
  const close =
    fullBefore === 1 && cells.length >= 2
      ? RESCUE_POINTS * (cells.length - 1)
      : 0;
  if (close) {
    earn(state, "rescues", close);
    state.closeCalls++;
  }

  const uniqueFind = !state.found.includes(recipe.out);
  if (uniqueFind) {
    // Attribute the discovery to the player's current chapter. Written
    // BEFORE `found.push` so a tile that happens to push the player over
    // a chapter threshold still counts under the chapter they were in
    // when they made it. 1-based to match the UI ("Chapter 1").
    state.discoveredAtChapter[recipe.out] = state.missions
      ? state.chapter + 1
      : chapterIndex(state.found.length) + 1;
    state.found.push(recipe.out);
    // Manifest check: if this discovery is on today's find-list, record
    // it in `manifestFound` in manifest order (not find order). Rebuild
    // via a filter so the invariant holds even if `manifestFound` ever
    // ends up out-of-order through a snapshot / resume round-trip.
    if (state.manifest && state.manifest.includes(recipe.out)) {
      const foundSet = new Set(state.manifestFound);
      foundSet.add(recipe.out);
      state.manifestFound = state.manifest.filter((id) => foundSet.has(id));
    }
    // Bonus check (T-0383): same ordering rule. No score (T-0385).
    if (state.bonus && state.bonus.includes(recipe.out) && !state.bonusFound.includes(recipe.out)) {
      const bonusSet = new Set(state.bonusFound);
      bonusSet.add(recipe.out);
      state.bonusFound = state.bonus.filter((id) => bonusSet.has(id));
      events.push({ type: "bonus-found", out: recipe.out });
    }
  }
  const first = uniqueFind;
  if (first) {
    events.push({
      type: "discovery",
      out: recipe.out,
      recipe: recipe.all,
      recipeId: recipe.id,
    });
  }
  // `howMade` is the most recent recipe used, not just the first. The
  // DetailCard renders every known variant of a recipe and highlights
  // this one; keeping it fresh means players see their latest path
  // marked even on items they'd previously made via another recipe.
  state.howMade[recipe.out] = recipe.all.slice();
  state.madeCounts[recipe.out] = (state.madeCounts[recipe.out] ?? 0) + 1;
  // T-0361: decayed dealer-side count. +1 on each make; decayed every
  // afterMove by MAKE_COUNT_DECAY so old over-makes forgive themselves
  // when newer recipes need the ingredient again.
  state.madeCountsEma[recipe.out] = (state.madeCountsEma[recipe.out] ?? 0) + 1;
  // T-0361: ring buffer of the last 8 makes, newest first. The dealer
  // reads the first few entries to block their ingredients from the next
  // tray, breaking tight make-X / deal-X's-partners / make-X loops.
  state.recentMakes.unshift(recipe.out);
  if (state.recentMakes.length > 8) state.recentMakes.length = 8;
  // Age progression: count unique first-time makes at the current age's band.
  // `ageNeed` is documented as "unique discoveries at the current age's band
  // needed to leave each age" — duplicates at the same band don't count, so
  events.push({
    type: "combine",
    cells: cells.slice(),
    inputs,
    inputSignature: [...recipe.all].sort().join("+"),
    at: choice,
    out: recipe.out,
    pts,
    mult,
    close,
  });

  // Missions (T-0458).
  if (state.missions) {
    tickMissions(state, bundle, {
      out: recipe.out,
      uniqueFind,
      mult,
      shipped: bundle.terminal.has(recipe.out),
    }, events);
  }

  // Terminal (finished thing): ship to the shelf.
  if (bundle.terminal.has(recipe.out)) {
    const bonus = Math.round(SHIP_POINTS * tierOf(bundle, recipe.out) * mult * repeat);
    state.board[choice] = null;
    earn(state, "ships", bonus);
    state.shelf.push(recipe.out);
    events.push({ type: "shipped", at: choice, out: recipe.out, bonus });
    return;
  }

  // Non-terminal: might chain if the new tile matches at its new cell.
  const next = matchAt(bundle, state.board, choice, recipe.out, state.n);
  if (next) {
    const chainCells = [choice, ...next.cells];
    // Chain steps auto-pick.
    resolveMatch(
      state,
      bundle,
      { recipe: next.recipe, cells: chainCells, mult: mult + 1, auto: true },
      events,
    );
  }
}

/** Levels climbed this run (T-0839): the level less a head start's. Pay
 *  follows it, so a head start pays as if it began at level 1. */
export function levelsClimbed(state: Pick<GameState, "chapter" | "startLevel">): number {
  return Math.max(0, state.chapter - ((state.startLevel ?? 1) - 1));
}

/** The level missions are drawn at (T-0839). From level 1, the level. A
 *  head start eases in: its first level plays like half its level, and
 *  each level climbed catches up three, so a level-25 start reaches full
 *  difficulty after six levels. Pay still follows `levelsClimbed`. */
export function missionLevel(state: Pick<GameState, "chapter" | "startLevel">): number {
  if ((state.startLevel ?? 1) <= 1) return state.chapter;
  const start = (state.startLevel ?? 1) - 1;
  return Math.min(state.chapter, Math.floor(start / 2) + 3 * levelsClimbed(state));
}

/** Deal a mission into the run (T-0458). */
function dealMission(state: GameState, bundle: ThemeBundle, challenge = false): Mission | null {
  // Predicted on the device (T-0647): the next mission is the server's to draw.
  if (state.rng.blind) return null;
  const m = drawMission({
    bundle,
    rng: state.rng,
    found: state.found,
    lifetimeKnown: state.lifetimeKnown,
    board: state.board,
    hold: state.hold,
    moves: state.moves,
    active: state.missions ?? [],
    nextId: state.nextMissionId,
    deadlines: state.lives != null,
    level: missionLevel(state),
    reach: reachFrom(bundle, runHave(state, bundle)),
    focus: state.focus ?? null,
    climbed: levelsClimbed(state),
    ...(challenge ? { challenge: true } : {}),
  });
  if (m) state.nextMissionId++;
  return m;
}

/** A challenge level begins (T-0724): the cards on show give way to one
 *  challenge. Nothing fits (or a blind prediction): the usual three. */
function startChallenge(state: GameState, bundle: ThemeBundle, events: Event[]): void {
  state.missions = [];
  state.focus = null;
  state.levelProgress = 0;
  const m = dealMission(state, bundle, true);
  if (m) {
    state.missions.push(m);
    events.push({ type: "challenge", mission: { ...m } });
  } else {
    setFocus(state, bundle);
    dealMissions(state, bundle);
  }
}

/** Pick the level's focus (T-0839), before its cards are dealt. Never on
 *  a blind RNG: the focus is the server's to draw, like the cards. */
function setFocus(state: GameState, bundle: ThemeBundle): void {
  if (state.rng.blind) return;
  const recent = state.focusHistory ?? [];
  const focus = pickFocus({ bundle, rng: state.rng, reach: reachFrom(bundle, runHave(state, bundle)), level: missionLevel(state), recent, found: state.found, active: state.missions ?? [] });
  state.focus = focus;
  if (focus) state.focusHistory = [...recent, focus].slice(-2);
}

/** Fill the mission row with fresh cards. */
function dealMissions(state: GameState, bundle: ThemeBundle): void {
  if (!state.missions) return;
  while (state.missions.length < MISSION_SLOTS) {
    const m = dealMission(state, bundle);
    if (!m) break;
    state.missions.push(m);
  }
}

/** Is a challenge on (T-0724)? */
export function challengeOn(state: Pick<GameState, "missions">): boolean {
  return !!state.missions?.some((m) => m.challenge);
}

/** Advance missions by one combine; pay out and replace finished ones. */
function tickMissions(
  state: GameState,
  bundle: ThemeBundle,
  tick: Parameters<typeof advanceMission>[2],
  events: Event[],
): void {
  const missions = state.missions;
  if (!missions) return;
  for (let i = 0; i < missions.length; i++) {
    const m = missions[i];
    if (!advanceMission(m, bundle, tick) || m.have < m.need) continue;
    earn(state, "missions", m.reward);
    // T-0722: the streak pays on top, then grows.
    const streak = state.missionStreak ?? 0;
    const bonus = streakBonus(m.reward, streak);
    if (bonus > 0) earn(state, "streaks", bonus);
    state.missionStreak = streak + 1;
    if (m.helper && state[m.helper] < HELPER_CAP) state[m.helper] += 1;
    state.missionsDone++;
    state.levelProgress++;
    logMission(state, m, true);
    const done = { ...m };
    missions.splice(i, 1);
    if (m.challenge) {
      // Beaten (T-0724): that's the level. The new level deals its cards.
      state.levelProgress = Math.max(state.levelProgress, MISSIONS_PER_LEVEL);
      missions.length = 0;
      events.push({ type: "mission-done", mission: done, next: null, streak: streak + 1, bonus });
      break;
    }
    const next = dealMission(state, bundle);
    if (next) missions.splice(i, 0, next);
    else i--;
    events.push({ type: "mission-done", mission: done, next, streak: streak + 1, bonus });
  }
}

/* ========================================================================
 * After a move: age bar, crumble, deal, game over.
 * ====================================================================== */

/** Compose the dealer's view from the current state + bundle. Centralises
 *  the manifest / partner-bias plumbing (T-0245) so every `dealTray`
 *  caller gets the same shape without reconstructing the object. */
function dealerViewFromState(state: GameState, bundle: ThemeBundle) {
  return applyDealerWeightHook({
    bundle,
    board: state.board,
    tray: state.tray,
    size: state.n,
    rng: state.rng,
    recentTrays: state.recentTrays,
    found: state.found,
    starters: state.starters,
    hold: state.hold,
    bonus: state.bonus,
    bonusFound: state.bonusFound,
    scripted: state.scripted,
    manifest: state.manifest,
    manifestFound: state.manifestFound,
    manifestPartnerBias: state.manifestPartnerBias,
    // T-0361: thread run-local make history into the dealer so it can
    // soft-bias against over-made items and block ingredients of recent
    // makes. Pass the decayed EMA (not the raw integer counts) so old
    // over-makes forgive themselves over time. Both are no-ops for daily
    // (diversify=false).
    madeCounts: state.madeCountsEma,
    recentMakes: state.recentMakes,
    // T-0317: kind-diversity cap + recency penalty apply to endless/
    // tutorial play. Daily runs skip them so the manifest solver's
    // reachability budget isn't squeezed by the extra biases.
    diversify: state.mode !== "daily",
    // T-0457: novelty dealer (endless). The clock is mutated in place.
    novelty: state.novelty,
    lifetimeKnown: state.lifetimeKnown,
    // T-0458: the dealer feeds open `make` missions.
    // T-0839: the next step on each deep target's path.
    missionTargets: missionTargets(state.missions, state.missions ? reachFrom(bundle, runHave(state, bundle)) : undefined),
  });
}

function afterMove(
  state: GameState,
  bundle: ThemeBundle,
  events: Event[],
): void {
  // T-0361: decay the dealer-side make-count EMA every tick. Old
  // over-makes forgive themselves so an ingredient needed by a
  // later-unlocked recipe isn't permanently under-served.
  for (const k of Object.keys(state.madeCountsEma)) {
    const next = state.madeCountsEma[k] * MAKE_COUNT_DECAY;
    if (next < MAKE_COUNT_EMA_EPS) delete state.madeCountsEma[k];
    else state.madeCountsEma[k] = next;
  }

  // 0. Daily manifest win: every item on the frozen per-day core list
  //    has been discovered. With unfound bonus items left (T-0383) the
  //    run carries on (the player banks with `finish` when they like);
  //    otherwise it ends here. `coreTurns` records when the core
  //    completed, for the leaderboard. Gated on `mode === "daily"`
  //    defensively; non-daily runs never carry a manifest.
  if (
    state.mode === "daily" &&
    state.manifest != null &&
    state.manifestFound.length >= state.manifest.length
  ) {
    const justCompleted = state.coreTurns == null;
    if (justCompleted) state.coreTurns = state.moves;
    const bonusLeft = state.bonus ? state.bonus.length - state.bonusFound.length : 0;
    if (bonusLeft <= 0) {
      state.over = true;
      events.push({ type: "over" });
      return;
    }
    if (justCompleted) events.push({ type: "core-complete", turns: state.moves });
  }

  // 1. Chapter up? Chapters are discovery-driven: each threshold is a
  //    cumulative find count (log-scaled; see progression.ts). Open-ended
  //    past the last computed threshold — the final chapter is the tail.
  // With missions on (endless), a level is MISSIONS_PER_LEVEL missions.
  const chapterUp = state.missions
    ? state.levelProgress >= MISSIONS_PER_LEVEL
    : state.found.length >= chapterThreshold(state.chapter + 1);
  if (chapterUp) {
    if (state.missions) state.levelProgress -= MISSIONS_PER_LEVEL;
    // T-0459: a level up gives a life back.
    if (state.lives != null) state.lives = Math.min(START_LIVES, state.lives + 1);
    state.chapter++;
    // T-0839: by levels climbed, so a head start doesn't pay its level's rate.
    earn(state, "levels", LEVEL_POINTS * levelsClimbed(state));
    // Grant amounts track the mid-chapter milestone count so helpers arrive
    // at predictable intervals as the player progresses. Monotonic — deeper
    // chapters get richer grants, clamped by HELPER_MAX.
    let grants: HelperGrants;
    if (state.missions) {
      // A missions level up deals the next level's cards or challenge: the
      // server's to draw, so the device never predicts one (T-0647, T-0742).
      if (state.rng.blind) throw new BlindRngError();
      // T-0720: a choice instead of a top-up, offered only on leaving a
      // challenge level, beaten or not (T-0742). One still on offer from
      // the last time is taken as its first option.
      if (isChallengeLevel(state.chapter - 1)) {
        if (state.levelReward?.length) takeReward(state, state.levelReward[0], events);
        state.levelReward = drawLevelRewards(state);
      }
      grants = { mv: 0, swap: 0, clear: 0, hint: 0, shore: 0, pluck: 0, pull: 0 };
      // T-0724: every fifth level is a challenge; after one, fresh cards.
      if (isChallengeLevel(state.chapter)) startChallenge(state, bundle, events);
      else {
        // T-0839: each level picks its focus; cards still on show stay.
        setFocus(state, bundle);
        if (state.missions.length === 0) dealMissions(state, bundle);
      }
    } else {
      grants = helperGrants(helperMilestoneIndex(state.found.length));
      applyHelperGrants(state, grants);
    }
    events.push({ type: "chapter-up", chapter: state.chapter, sample: [], grants });
    // Clear the tray so step 3 re-deals. Keeps the chapter transition
    // feeling like a real break rather than a silent label swap.
    state.tray.fill(null);
  }

  // 1b. Mission deadlines (T-0459). A mission out of turns costs a life
  //     and is replaced; the last life ends the run.
  if (state.missions && state.lives != null) {
    for (let i = 0; i < state.missions.length; i++) {
      const m = state.missions[i];
      if (m.turns == null || state.moves - m.dealtAt < m.turns) continue;
      state.lives--;
      state.missionStreak = 0;
      logMission(state, m, false);
      state.missions.splice(i, 1);
      if (m.challenge) {
        // Missed (T-0724): back to the usual cards at this level.
        state.missions.length = 0;
        if (state.lives > 0) {
          setFocus(state, bundle);
          dealMissions(state, bundle);
        }
        events.push({ type: "mission-failed", mission: { ...m }, next: state.missions[0] ?? null, lives: state.lives });
        if (state.lives <= 0) {
          state.over = true;
          events.push({ type: "over" });
          return;
        }
        break;
      }
      const next = state.lives > 0 ? dealMission(state, bundle) : null;
      if (next) state.missions.splice(i, 0, next);
      else i--;
      events.push({ type: "mission-failed", mission: { ...m }, next, lives: state.lives });
      if (state.lives <= 0) {
        state.over = true;
        events.push({ type: "over" });
        return;
      }
    }
  }

  // 2. Crumble. Time-based + occupancy-scaled: TTL ramps from
  //    CRUMBLE_TTL_MAX (empty board) to CRUMBLE_TTL_MIN (full board) so
  //    pressure emerges from the player's own state. Shore exempts a tile
  //    until its cell changes. Once a tile enters the last 3 ticks of its
  //    TTL, its remaining countdown is locked (`warn`) so a sudden
  //    occupancy jump can't skip the visible warning — the player always
  //    sees a smooth N → 1 → gone.
  const gone: number[] = [];
  let filled = 0;
  for (const v of state.board) if (v) filled++;
  const occupancy = state.board.length > 0 ? filled / state.board.length : 0;
  // A challenge crumbles sooner (T-0724).
  const ttl = challengeOn(state)
    ? Math.max(2, effectiveCrumbleTtl(occupancy) - CHALLENGE_CRUMBLE)
    : effectiveCrumbleTtl(occupancy);
  for (let i = 0; i < state.board.length; i++) {
    const v = state.board[i];
    if (!v) { state.crumb[i] = null; continue; }
    if (state.shored[i]) { state.crumb[i] = null; continue; }
    const cur = state.crumb[i];
    const c = cur && cur.id === v ? cur : (state.crumb[i] = { id: v, n: 0 });
    c.n++;
    if (c.warn != null) {
      c.warn--;
      if (c.warn <= 0) gone.push(i);
    } else {
      const remaining = ttl + 1 - c.n;
      if (remaining <= 3) {
        // Entering the warning window. Clamp to at least 1 so a sudden TTL
        // drop that would otherwise crumble instantly still gives one
        // visible tick.
        c.warn = Math.max(1, remaining);
      }
    }
  }
  if (gone.length) {
    events.push({ type: "crumble", cells: gone.slice() });
    for (const i of gone) {
      state.board[i] = null;
      state.crumb[i] = null;
      state.shored[i] = false;
    }
  }

  // 2b. Hold-zone resize. Capacity grows with chapter; shrinking only
  //     happens if the capacity config changes mid-run. Held tiles never
  //     crumble — hold is a permanent stash until the player places the
  //     tile on the board or the game ends.
  const cap = holdCapacity(state.chapter);
  const holdGone: number[] = [];
  const holdGoneTiles: string[] = [];
  if (state.hold.length < cap) {
    while (state.hold.length < cap) state.hold.push(null);
  } else if (state.hold.length > cap) {
    for (let i = cap; i < state.hold.length; i++) {
      const v = state.hold[i];
      if (v) {
        holdGone.push(i);
        holdGoneTiles.push(v);
      }
    }
    state.hold.length = cap;
  }
  if (holdGone.length) {
    events.push({ type: "hold-crumble", slots: holdGone, tiles: holdGoneTiles });
  }

  // Predicted on the device (T-0647): the deal and the game-over check
  // (which depends on the deal) are the server's; its answer brings both.
  if (state.rng.blind) return;

  // 3. Deal if the tray is empty.
  if (state.tray.every((t) => t == null)) {
    dealTray(dealerViewFromState(state, bundle));
    events.push({ type: "dealt" });
  }

  // 4. Game over if the player has no legal action left. A full board is
  //    *not* enough — a `drop-on` can still combine onto an occupied cell,
  //    a `move` can relocate or combine on-board, and spends (`swap`,
  //    `clear`, `hold`) give the player a way forward. See
  //    `hasAnyLegalAction` for the full predicate.
  if (!hasAnyLegalAction(state, bundle)) {
    state.over = true;
    events.push({ type: "over" });
  }
}

/** True if the player can *finish a combine* this turn using only organic
 *  actions — tray/hold → board, no helper spend. Covers `drop-on` that
 *  completes a group and `place`-on-empty that completes a group with its
 *  neighbours. Pure placement on an empty cell that doesn't combine, or
 *  stashing a tray tile into hold, is organic but non-finishing and lives in
 *  `hasOrganicNonFinishingMove`.
 *
 *  Used (with `hasHelperMove`) to detect the "last chance" state: no organic
 *  path finishes, but a helper could still produce one. */
export function hasOrganicFinishingMove(state: GameState, bundle: ThemeBundle): boolean {
  const size = state.n;
  const sources: Array<string | null> = [...state.tray, ...state.hold];
  for (const t of sources) {
    if (t == null) continue;
    for (let j = 0; j < state.board.length; j++) {
      const cell = state.board[j];
      if (cell == null) {
        if (matchAt(bundle, state.board, j, t, size)) return true;
      } else {
        if (matchOn(bundle, state.board, j, t, size)) return true;
      }
    }
  }
  return false;
}

/** Organic actions that keep the game alive but can't score on their own:
 *  placing a tray/hold tile on an empty cell with no combine, or stashing a
 *  tray tile into a free hold slot. Separated from `hasOrganicFinishingMove`
 *  so the "last chance" check can key on *finishing* specifically. */
export function hasOrganicNonFinishingMove(state: GameState): boolean {
  const anyEmpty = state.board.some((v) => v == null);
  const trayHasTile = state.tray.some((t) => t != null);
  const holdHasTile = state.hold.some((t) => t != null);
  if (anyEmpty && (trayHasTile || holdHasTile)) return true;
  if (trayHasTile && state.hold.some((v) => v == null)) return true;
  return false;
}

/** True if the player has at least one helper spend available that opens a
 *  path forward: `mv` (relocate or on-board combine), `swap` (new tray),
 *  `clear` (remove any tile), `pluck` (lift to hold), or `wipe-board` once
 *  `WIPE_UNLOCK_CHAPTER` is reached and a charge is left to pay for it. Mirrors the helper branches in
 *  `hasAnyLegalAction` — keep in sync if that predicate grows. */
export function hasHelperMove(state: GameState, bundle: ThemeBundle): boolean {
  const size = state.n;
  const anyOccupied = state.board.some((v) => v != null);
  const freeHoldSlot = state.hold.some((v) => v == null);

  if (state.mv > 0 && anyOccupied) {
    for (let i = 0; i < state.board.length; i++) {
      const t = state.board[i];
      if (!t) continue;
      for (const j of edgeNeighbours(i, size)) {
        if (state.board[j] == null) return true;
        if (matchOn(bundle, state.board, j, t, size)) return true;
      }
    }
  }
  if (state.swaps > 0) return true;
  if (state.clears > 0 && anyOccupied) return true;
  if (state.pluck > 0 && anyOccupied && freeHoldSlot) return true;
  if (canWipe(state)) return true;
  return false;
}

/** True if the player has at least one action available that changes state.
 *  Used to decide game-over: a full board is not game-over as long as a
 *  tray/hold tile can `drop-on`, a `move` is available, or the player has
 *  a `swap` / `clear` / `hold` spend to take.
 *
 *  Does not consider `undo` (reverts rather than progresses) or `shore`
 *  (doesn't open new placements on its own). */
export function hasAnyLegalAction(state: GameState, bundle: ThemeBundle): boolean {
  return (
    hasOrganicNonFinishingMove(state) ||
    hasOrganicFinishingMove(state, bundle) ||
    hasHelperMove(state, bundle)
  );
}

/* ========================================================================
 * Reducer
 * ====================================================================== */

export function newGame(
  theme: ThemeKey,
  bundle: ThemeBundle,
  opts: {
    mode?: Mode;
    daily?: string | null;
    size?: number;
    seed?: number;
    /** Daily manifest ids (T-0241). Only honoured for `mode === "daily"`;
     *  silently dropped for endless / tutorial since those modes
     *  have no manifest win condition. Order is manifest-stable. */
    manifest?: string[] | null;
    /** Dealer partner-bias multiplier for unfound manifest items (T-0245).
     *  Only honoured when `mode === "daily"` AND a non-empty manifest is
     *  set; falls back to 0 (no-op) otherwise. */
    manifestPartnerBias?: number | null;
    /** Daily bonus ids (T-0383). Only honoured alongside a non-empty
     *  daily manifest; ids already on the manifest are dropped. */
    bonus?: string[] | null;
    /** Scripted dealer queue — tutorial mode only. Copied into
     *  `state.scripted`; consumed from the front on every `dealTray`.
     *  Tiles must exist in the bundle or the dealer will insert `null`
     *  slots and the reducer will treat them as empty (safe but boring). */
    scripted?: string[];
    /** Extra item ids eligible as starter seed tiles alongside `bundle.base`
     *  (T-0302). Endless-only — callers should pass the lifetime collection
     *  intersected with this theme's `mid` set so previously-discovered items
     *  can appear on the starting board. Ignored for daily / tutorial. */
    starterPool?: string[];
    /** Endless lifetime collection (item ids) at run start (T-0457).
     *  Filtered to this bundle's items. Ignored outside endless. */
    lifetimeKnown?: string[];
    /** Novelty dealer + scoring (T-0457). Defaults to on for endless and
     *  is always off for other modes. Sims pass false for a baseline. */
    novelty?: boolean;
    /** Missions instead of chapters (T-0458). Defaults to on for endless
     *  and is always off for other modes. */
    missions?: boolean;
    /** Mission turn budgets + lives (T-0459). Defaults to on whenever
     *  missions are. */
    lives?: boolean;
    /** Begin an endless missions game at this level, 1-based (T-0723).
     *  The caller checks the player has reached it (`startLevels`). */
    startLevel?: number;
  } = {},
): ReduceResult {
  const daily = opts.daily ?? null;
  // Default mode from presence of a day key: daily → "daily", else
  // "endless".
  const mode: Mode = opts.mode ?? (daily ? "daily" : "endless");
  const size = opts.size ?? 6;
  const seed =
    opts.seed ?? (daily ? dailySeed(daily) : freshEndlessSeed());
  // Manifest is a daily-only concept. Empty-array manifests are coerced
  // to null so the engine's win check (`manifestFound.length >= manifest.length`)
  // doesn't fire immediately on a zero-length list.
  const rawManifest = mode === "daily" ? opts.manifest ?? null : null;
  const manifest =
    rawManifest && rawManifest.length > 0 ? rawManifest.slice() : null;
  // Partner-bias is a dealer tweak; irrelevant without a manifest. Clamp
  // negative / absurdly large values to [0, 2] to match
  // `normaliseDailyConfig`'s validation.
  const rawBias = manifest ? opts.manifestPartnerBias ?? 0 : 0;
  const manifestPartnerBias = Number.isFinite(rawBias)
    ? Math.max(0, Math.min(2, rawBias as number))
    : 0;
  const bonusRaw = manifest ? (opts.bonus ?? []).filter((id) => !manifest.includes(id)) : [];
  const bonus = bonusRaw.length > 0 ? [...new Set(bonusRaw)] : null;
  const state: GameState = {
    theme,
    mode,
    daily,
    n: size,
    rng: makeRng(seed),
    board: Array(size * size).fill(null),
    tray: Array(3).fill(null),
    score: 0,
    made: 0,
    longest: 0,
    found: [],
    madeCounts: {},
    madeCountsEma: {},
    recentMakes: [],
    howMade: {},
    discoveredAtChapter: {},
    swaps: 0,
    clears: 0,
    hints: 0,
    mv: 0,
    shore: 0,
    pluck: 0,
    pulls: 0,
    history: [],
    historyLevel: {},
    historyTurn: {},
    scoreBy: {},
    over: false,
    newBest: false,
    moves: 0,
    shelf: [],
    hold: Array(holdCapacity(0)).fill(null),
    chapter: 0,
    crumb: Array(size * size).fill(null),
    shored: Array(size * size).fill(false),
    closeCalls: 0,
    recentTrays: [],
    choosing: null,
    undos: 1,
    lastSnapshot: null,
    debug: false,
    manifest,
    manifestFound: [],
    manifestPartnerBias,
    bonus,
    bonusFound: [],
    starters: [],
    coreTurns: null,
    initialSeed: mode === "daily" ? seed : null,
    scripted: opts.scripted ? opts.scripted.slice() : undefined,
    lifetimeKnown:
      mode === "endless" && opts.lifetimeKnown
        ? [...new Set(opts.lifetimeKnown.filter((id) => bundle.items.has(id)))].sort()
        : [],
    novelty: mode === "endless" && opts.novelty !== false ? { since: 0 } : null,
    missions: mode === "endless" && opts.missions !== false ? [] : null,
    missionsDone: 0,
    levelProgress: 0,
    nextMissionId: 1,
    lives: mode === "endless" && opts.missions !== false && opts.lives !== false ? START_LIVES : null,
    missionLog: [],
    missionStreak: 0,
    levelReward: null,
  };

  // Initial helpers scale to age-0's band population — see HELPER_PER_ITEMS.
  applyHelperGrants(state, helperGrants(0));

  // Seed a few starting tiles that don't already combine. The prototype
  // used fixed cells per board size (lines 3364); we sample positions from
  // the game RNG instead so endless runs don't always start with the same
  // tray layout. Daily stays deterministic because the RNG is seeded from
  // the day key — same shuffle every time for the same day.
  //
  // Tutorial: skip seeding entirely. An empty board means every combine
  // the player makes is one they explicitly set up, and random seed
  // tiles can't accidentally auto-combine with the scripted deck
  // (e.g. a seeded "water" fighting the deck's rock+water story).
  const seedCount = mode === "tutorial" ? 0 : mode === "daily" ? DAILY_STARTERS : size === 6 ? 5 : 4;
  // Candidate cells: interior-ish positions, avoiding edges that touch each
  // other too tightly. These are a superset of the prototype's hardcoded
  // picks for each board size, so starts stay visually "spread out".
  const candidateCells =
    size === 6
      ? [7, 8, 10, 13, 15, 16, 19, 20, 22, 25, 27, 28]
      : [6, 7, 8, 11, 13, 16, 17, 18];
  const spots = shuffle(state.rng, candidateCells).slice(0, seedCount);
  const seedTiles: string[] = [];
  const events: Event[] = [];
  // Starter pool: `bundle.base` plus a themed slice of early-era mids
  // (T-0324). Historically only endless runs with a `starterPool` got extras
  // (T-0302), which meant daily and fresh-endless starts always landed the
  // same ~4 atoms for themes with a tiny base set ("everything" has 4). The
  // mid widening gives each seed a visibly different starter board while
  // staying deterministic — the day's RNG picks from the pool.
  //
  // Extras are weighted by inverse band (1 / (band + 1)) so late-game items
  // don't dominate the starting board. Bases always carry weight 1. A floor
  // of base picks guarantees the player can kick off from scratch.
  //
  // `STARTER_MID_MAX_BAND` scopes the themed widening to early-era outputs
  // so starters feel like "stuff you'd recognise from age 1–2", not a random
  // tile from deep in the tree.
  const STARTER_MID_MAX_BAND = 2;
  const baseSet = new Set(bundle.base);
  const discoveryExtras =
    mode === "endless" && opts.starterPool
      ? opts.starterPool.filter(
          (x) => !baseSet.has(x) && !bundle.tools.has(x),
        )
      : [];
  // Tutorial keeps an empty board (seedCount is already 0); skip the pool
  // build entirely to keep behaviour identical.
  const themedExtras = mode === "tutorial" ? [] : bundle.mid.filter((x) => {
    if (baseSet.has(x)) return false;
    if (bundle.tools.has(x)) return false;
    const band = bundle.outBand.get(x);
    if (band == null || band > STARTER_MID_MAX_BAND) return false;
    return true;
  });
  const extraStarters = discoveryExtras.length > 0 || themedExtras.length > 0
    ? Array.from(new Set([...discoveryExtras, ...themedExtras]))
    : [];
  const wideStarters = extraStarters.length > 0
    ? [...bundle.base, ...extraStarters]
    : bundle.base;
  const wideWeights = extraStarters.length > 0
    ? wideStarters.map((id) => {
        if (baseSet.has(id)) return 1;
        const band = bundle.outBand.get(id) ?? 99;
        return 1 / (band + 1);
      })
    : null;
  const BASE_FLOOR = Math.min(2, bundle.base.length);
  // A recipe to start on (T-0615): the ingredients of one ordinary recipe
  // (not a star or an element, 2–3 parts, no tools) seeded apart, so a new
  // player's first missions can point at something recognisable instead of
  // only the stars and elements the base atoms make.
  if (mode !== "daily" && mode !== "tutorial" && extraStarters.length > 0) {
    const eligible = new Set([...bundle.base, ...extraStarters]);
    const options = bundle.recipes.filter(
      (r) =>
        r.all.length >= 2 &&
        r.all.length <= 3 &&
        !ROOT_KINDS.has(bundle.items.get(r.out)?.kind ?? "") &&
        r.all.every((x) => eligible.has(x) && !bundle.tools.has(x)),
    );
    if (options.length > 0) {
      // Lean to recognisable outputs (minerals count half) made from
      // recognisable things (each root-kind ingredient counts 0.4×).
      const weights = options.map(
        (r) =>
          (bundle.items.get(r.out)?.kind === "mineral" ? 0.5 : 1) *
          0.4 ** r.all.filter((x) => ROOT_KINDS.has(bundle.items.get(x)?.kind ?? "")).length,
      );
      const first = pickWeighted(state.rng, options, weights);
      for (const x of first?.all ?? []) {
        if (seedTiles.length < spots.length && !seedTiles.includes(x)) seedTiles.push(x);
      }
    }
  }
  // Pick until we hit seedCount, falling back to base-only when we'd miss
  // the base floor. Weighted when extras are present; uniform otherwise.
  for (let k = 0; mode !== "daily" && seedTiles.length < spots.length && k < 50; k++) {
    const basesSoFar = seedTiles.filter((t) => baseSet.has(t)).length;
    const remaining = spots.length - seedTiles.length;
    const needBasesNow = BASE_FLOOR - basesSoFar >= remaining;
    // A spread of kinds (T-0615): root kinds (elements, cosmic) and kinds
    // already on the board count for less, so a new player's first board
    // isn't mostly atoms and ores.
    const x = needBasesNow || !wideWeights
      ? pick(state.rng, bundle.base)
      : pickWeighted(state.rng, wideStarters, wideWeights.map((w, i) => w * starterVariety(bundle, wideStarters[i], seedTiles)));
    if (x && !seedTiles.includes(x) && !bundle.tools.has(x)) {
      seedTiles.push(x);
    }
  }
  if (mode === "daily") {
    // Daily (T-0391): sample uniformly from every non-terminal item (any
    // tile that goes into some recipe, tools included), no bias toward
    // base or early-era tiles. Walk a seeded shuffle and place each tile
    // unless it would combine with the seeds already down. No duplicates.
    const pool = [...bundle.ingredients].sort();
    const order = shuffle(state.rng, pool);
    let k = 0;
    for (const x of order) {
      if (k >= spots.length) break;
      const cell = spots[k];
      if (matchAt(bundle, state.board, cell, x, size)) continue;
      state.board[cell] = x;
      state.starters.push(x);
      k++;
    }
  } else {
    // Each seed takes the first free spot where it wouldn't combine with
    // the seeds already down (T-0615: the starting recipe's ingredients
    // land apart rather than being dropped).
    const free = [...spots];
    for (const x of seedTiles) {
      const at = free.findIndex((cell) => !matchAt(bundle, state.board, cell, x, size));
      if (at < 0) continue;
      state.board[free[at]] = x;
      free.splice(at, 1);
    }
  }

  // A head start (T-0723): the level, its hold, and a helper of each kind
  // per START_LEVEL_EVERY levels skipped (up to the cap) for the rewards
  // the skipped levels would have offered. Before the missions are dealt,
  // so they come at the level's difficulty.
  const startLevel = state.missions && opts.startLevel && opts.startLevel > 1 ? Math.floor(opts.startLevel) : 1;
  if (startLevel > 1) {
    state.chapter = startLevel - 1;
    state.startLevel = startLevel;
    state.hold = Array(holdCapacity(state.chapter)).fill(null);
    const extra = Math.floor(startLevel / START_LEVEL_EVERY);
    for (const k of Object.keys(HELPER_FIELD) as Array<keyof HelperGrants>) {
      const f = HELPER_FIELD[k];
      state[f] = Math.max(state[f], Math.min(HELPER_CAP, state[f] + extra));
    }
  }
  if (state.missions) {
    const r = REDRAW_START + (startLevel > 1 ? Math.floor(startLevel / START_LEVEL_EVERY) : 0);
    state.redraws = Math.min(HELPER_CAP, r);
  }

  // Missions are dealt after the starting board so they can use it. A
  // head start to a challenge level begins with its challenge (T-0724).
  if (state.missions) {
    if (startLevel > 1 && isChallengeLevel(state.chapter)) startChallenge(state, bundle, events);
    else {
      setFocus(state, bundle);
      dealMissions(state, bundle);
    }
  }

  dealTray(dealerViewFromState(state, bundle));
  events.push({ type: "dealt" });
  noteHistory(state, bundle);

  return { state, events };
}

/** Reduce one action. Pure: returns a new state and the event list without
 *  mutating the input. */
export function reduce(
  prev: GameState,
  bundle: ThemeBundle,
  action: Action,
): ReduceResult {
  const result = reduceInner(prev, bundle, action);
  // History bookkeeping (T-0393) for any action that produced a new state.
  if (result.state !== prev) noteHistory(result.state, bundle);
  return result;
}

function reduceInner(
  prev: GameState,
  bundle: ThemeBundle,
  action: Action,
): ReduceResult {
  if (prev.over && action.type !== "new-game" && !action.type.startsWith("debug-")) {
    return { state: prev, events: [] };
  }
  const state = cloneState(prev);
  const events: Event[] = [];

  switch (action.type) {
    case "new-game":
      return newGame(action.theme, bundle, {
        mode: action.mode,
        daily: action.daily,
        size: action.size,
        seed: action.seed,
        manifest: action.manifest ?? null,
        manifestPartnerBias: action.manifestPartnerBias ?? null,
        bonus: action.bonus ?? null,
      });

    case "choose": {
      if (!state.choosing) return { state: prev, events: [] };
      const choice = state.choosing.options[action.outputIndex];
      if (!choice) return { state: prev, events: [] };
      // A "?" picked before the server's order arrived (T-0647).
      if (state.choosing.blindOrder && !state.found.includes(choice.out)) throw new BlindRngError();
      const mult = state.choosing.mult;
      // Ingredients-dialog branch (T-0270): the player picked which
      // ingredient set to consume. If that recipe has output alternatives,
      // chain into a classic 'outputs' picker rather than resolving blind.
      if (state.choosing.kind === "ingredients") {
        const idx = action.outputIndex;
        const cells = state.choosing.optionCells?.[idx] ?? state.choosing.cells;
        const alts = alternatives(bundle, choice);
        state.choosing = null;
        if (alts.length > 1) {
          state.choosing = {
            ...orderChoosingOptions(state, alts),
            cells,
            mult,
            kind: "outputs",
          };
          return { state, events };
        }
        finishResolve(state, bundle, choice, cells, mult, events);
        afterMove(state, bundle, events);
        sealIfDiscovered(state, events);
        return { state, events };
      }
      const seedCells = state.choosing.cells;
      state.choosing = null;
      finishResolve(state, bundle, choice, seedCells, mult, events);
      afterMove(state, bundle, events);
      sealIfDiscovered(state, events);
      return { state, events };
    }

    case "cancel-choice": {
      // Back out of a cancellable picker (today: promote only). The
      // promote handler captured `lastSnapshot` and bumped `moves` /
      // `score` before opening the picker; restoring that snapshot rolls
      // those mutations back cleanly — the source tile was never
      // consumed, so no board state is lost.
      if (!state.choosing || !state.choosing.cancellable) {
        return { state: prev, events: [] };
      }
      if (!state.lastSnapshot) {
        // Shouldn't happen for a cancellable picker (promote always
        // captures one), but fall through gracefully: just drop the
        // picker and leave other state alone.
        state.choosing = null;
        return { state, events };
      }
      return { state: state.lastSnapshot, events };
    }

    case "place": {
      const src = action.source ?? "tray";
      const srcArr = src === "hold" ? state.hold : state.tray;
      const t = srcArr[action.slot];
      if (t == null) return { state: prev, events: [] };
      if (state.board[action.cell] != null) return { state: prev, events: [] };
      state.lastSnapshot = snapshotState(prev);
      srcArr[action.slot] = null;
      if (src === "hold") compactHold(state.hold);
      state.moves++;
      earn(state, "moves", SCORE_RULES.move);
      state.board[action.cell] = t;
      state.shored[action.cell] = false;
      events.push({ type: "placed", at: action.cell, tile: t });

      const matches = allMatchesAt(bundle, state.board, action.cell, t, state.n);
      if (matches.length > 1) {
        openIngredientsChoice(state, bundle, action.cell, matches, 1);
        return { state, events };
      }
      const m = matches[0] ?? null;
      if (m) {
        const cells = [action.cell, ...m.cells];
        const r = resolveMatch(
          state,
          bundle,
          { recipe: m.recipe, cells, mult: 1, auto: false },
          events,
        );
        if (r.needsChoice) {
          state.choosing = {
            ...orderChoosingOptions(state, alternatives(bundle, m.recipe)),
            cells,
            mult: 1,
            kind: "outputs",
          };
          return { state, events };
        }
      }
      afterMove(state, bundle, events);
      sealIfDiscovered(state, events);
      return { state, events };
    }

    case "drop-on": {
      const src = action.source ?? "tray";
      const srcArr = src === "hold" ? state.hold : state.tray;
      const t = srcArr[action.slot];
      if (t == null) return { state: prev, events: [] };
      const y = state.board[action.cell];
      if (y == null) return { state: prev, events: [] };
      const matches = allMatchesOn(bundle, state.board, action.cell, t, state.n);
      if (matches.length === 0) {
        events.push({ type: "nope", at: action.cell });
        return { state, events };
      }
      state.lastSnapshot = snapshotState(prev);
      srcArr[action.slot] = null;
      if (src === "hold") compactHold(state.hold);
      state.moves++;
      earn(state, "moves", SCORE_RULES.move);
      if (matches.length > 1) {
        openIngredientsChoice(state, bundle, action.cell, matches, 1);
        return { state, events };
      }
      const m = matches[0];
      const cells = m.cells.slice(); // includes the target cell
      const r = resolveMatch(
        state,
        bundle,
        { recipe: m.recipe, cells, mult: 1, auto: false },
        events,
      );
      if (r.needsChoice) {
        state.choosing = {
          ...orderChoosingOptions(state, alternatives(bundle, m.recipe)),
          cells,
          mult: 1,
          kind: "outputs",
        };
        return { state, events };
      }
      afterMove(state, bundle, events);
      sealIfDiscovered(state, events);
      return { state, events };
    }

    case "hold": {
      // Move a tray tile into the first empty hold slot. Commit-until-used:
      // once stored, the tile only leaves by being placed or by crumbling
      // on chapter-up. Counts as a move (afterMove runs below).
      const t = state.tray[action.slot];
      if (t == null) return { state: prev, events: [] };
      const target = state.hold.findIndex((v) => v == null);
      if (target === -1) return { state: prev, events: [] };
      state.tray[action.slot] = null;
      state.hold[target] = t;
      state.moves++;
      afterMove(state, bundle, events);
      return { state, events };
    }

    case "swap": {
      if (!state.debug && state.swaps <= 0) return { state: prev, events: [] };
      if (!state.debug) state.swaps--;
      state.tray = [null, null, null];
      dealTray(dealerViewFromState(state, bundle));
      events.push({ type: "dealt" });
      return { state, events };
    }

    case "clear": {
      if (!state.debug && state.clears <= 0) return { state: prev, events: [] };
      if (state.board[action.cell] == null) return { state: prev, events: [] };
      if (!state.debug) state.clears--;
      state.board[action.cell] = null;
      state.crumb[action.cell] = null;
      state.shored[action.cell] = false;
      return { state, events };
    }

    case "move": {
      if (!state.debug && state.mv <= 0) return { state: prev, events: [] };
      const tile = state.board[action.from];
      if (!tile) return { state: prev, events: [] };
      if (!state.debug) state.mv--;
      // Moving onto an empty cell: relocate, then check for a combine at
      // the new cell (symmetric with `place`). The shore flag follows the
      // tile — a shored tile stays shored when the player relocates it.
      if (state.board[action.to] == null) {
        state.lastSnapshot = snapshotState(prev);
        const wasShored = state.shored[action.from];
        state.board[action.from] = null;
        state.crumb[action.from] = null;
        state.shored[action.from] = false;
        state.board[action.to] = tile;
        state.shored[action.to] = wasShored;
        const matches = allMatchesAt(bundle, state.board, action.to, tile, state.n);
        if (matches.length > 1) {
          openIngredientsChoice(state, bundle, action.to, matches, 1);
          return { state, events };
        }
        const m = matches[0] ?? null;
        if (m) {
          const cells = [action.to, ...m.cells];
          const r = resolveMatch(
            state,
            bundle,
            { recipe: m.recipe, cells, mult: 1, auto: false },
            events,
          );
          if (r.needsChoice) {
            state.choosing = {
              ...orderChoosingOptions(state, alternatives(bundle, m.recipe)),
              cells,
              mult: 1,
              kind: "outputs",
            };
            return { state, events };
          }
        }
        sealIfDiscovered(state, events);
        return { state, events };
      }
      // Moving onto a tile: try drop-on-top.
      const matches = allMatchesOn(bundle, state.board, action.to, tile, state.n);
      if (matches.length === 0) {
        events.push({ type: "nope", at: action.to });
        return { state, events };
      }
      state.lastSnapshot = snapshotState(prev);
      state.board[action.from] = null;
      state.crumb[action.from] = null;
      state.shored[action.from] = false;
      if (matches.length > 1) {
        openIngredientsChoice(state, bundle, action.to, matches, 1);
        return { state, events };
      }
      const m = matches[0];
      // The cells involved come from matchOn and already include the target.
      const cells = m.cells.slice();
      const r = resolveMatch(
        state,
        bundle,
        { recipe: m.recipe, cells, mult: 1, auto: false },
        events,
      );
      if (r.needsChoice) {
        state.choosing = {
          ...orderChoosingOptions(state, alternatives(bundle, m.recipe)),
          cells,
          mult: 1,
          kind: "outputs",
        };
        return { state, events };
      }
      // Move helpers skip the after-turn step (no crumble, no deal).
      sealIfDiscovered(state, events);
      return { state, events };
    }

    case "promote": {
      // Transform a board tile via a 1-input recipe (e.g. star → supernova).
      // Reachability fix: these recipes have no partner tile so they can't
      // fire via placement or drop-on. Promote is a deliberate player
      // action, costs a turn like a regular combine, and runs the full
      // after-move cycle (crumble, deal). Multi-output 1-input recipes go
      // through the normal `choosing` path.
      const tile = state.board[action.cell];
      if (tile == null) return { state: prev, events: [] };
      const rs = (bundle.byIngredient.get(tile) ?? []).filter(
        (r) => r.all.length === 1,
      );
      // All 1-input recipes for this tile are eligible — even if the
      // player hasn't discovered the output yet. Promote is the only way
      // to reveal these chains in-game (star → supernova → heavy
      // elements), so gating on `found` creates a chicken-and-egg where
      // the player can never discover them without the web. Known
      // outputs are still used to **order** the ChoicePicker (already
      // known first) via `orderChoosingOptions`, keeping surprise where
      // it matters.
      if (rs.length === 0) return { state: prev, events: [] };
      state.lastSnapshot = snapshotState(prev);
      state.moves++;
      earn(state, "moves", SCORE_RULES.move);
      const seedRecipe = rs[0];
      const cells = [action.cell];
      if (rs.length === 1) {
        finishResolve(state, bundle, seedRecipe, cells, 1, events);
      } else {
        state.choosing = {
          ...orderChoosingOptions(state, rs),
          cells,
          mult: 1,
          cancellable: true,
        };
        return { state, events };
      }
      afterMove(state, bundle, events);
      sealIfDiscovered(state, events);
      return { state, events };
    }

    case "hint": {
      // Phase 2 engine doesn't yet pre-plan hint content; just decrement
      // if a hint is available. The UI/engine integration lands with the
      // overlays in Phase 4.
      if (!state.debug && state.hints <= 0) return { state: prev, events: [] };
      if (!state.debug) state.hints--;
      return { state, events };
    }

    case "shore": {
      // Permanently exempt one crumbling tile from the crumble pass. The
      // flag clears automatically when the tile at this cell changes
      // (combine, move, clear, or a new placement on top). Only applies
      // to a tile that's actually counting down — on-age tiles have a
      // null counter and gain nothing.
      if (!state.debug && state.shore <= 0) return { state: prev, events: [] };
      const tile = state.board[action.cell];
      if (!tile) return { state: prev, events: [] };
      const c = state.crumb[action.cell];
      if (!c || c.id !== tile) return { state: prev, events: [] };
      if (!state.debug) state.shore--;
      state.crumb[action.cell] = null;
      state.shored[action.cell] = true;
      return { state, events };
    }

    case "unshore": {
      // Release a previously shored tile. The shore charge was already
      // spent — unshore does NOT refund it (that would make shore a
      // reusable resource). The next afterMove tick arms a fresh crumble
      // counter via the lazy init in the crumble pass; no explicit
      // reset needed here.
      if (!state.shored[action.cell]) return { state: prev, events: [] };
      state.shored[action.cell] = false;
      return { state, events };
    }

    case "pull": {
      // History pull (T-0393): copy something you've already had this run
      // into the first empty hold slot. Costs a charge and a turn (crumble
      // ticks, afterMove runs), so it's a deliberate trade, never free.
      if (!state.debug && state.pulls <= 0) return { state: prev, events: [] };
      if (!state.history.includes(action.item)) return { state: prev, events: [] };
      // Terminal items combine into nothing; they're history, not stock.
      if (bundle.terminal.has(action.item)) return { state: prev, events: [] };
      const target = state.hold.findIndex((v) => v == null);
      if (target === -1) return { state: prev, events: [] };
      // Tools are never duplicated (same rule as the dealer).
      if (
        bundle.tools.has(action.item) &&
        (state.board.includes(action.item) ||
          state.tray.includes(action.item) ||
          state.hold.includes(action.item))
      ) {
        return { state: prev, events: [] };
      }
      if (!state.debug) state.pulls--;
      state.hold[target] = action.item;
      state.moves++;
      afterMove(state, bundle, events);
      return { state, events };
    }

    case "pluck-hold": {
      // Lift a board tile into the first empty hold slot. Not a turn:
      // skips afterMove (no crumble tick, no re-deal), symmetric with
      // the move helper. Crumble counter and shore flag on the source
      // cell clear with the tile.
      if (!state.debug && state.pluck <= 0) return { state: prev, events: [] };
      const tile = state.board[action.cell];
      if (!tile) return { state: prev, events: [] };
      const target = state.hold.findIndex((v) => v == null);
      if (target === -1) return { state: prev, events: [] };
      if (!state.debug) state.pluck--;
      state.board[action.cell] = null;
      state.crumb[action.cell] = null;
      state.shored[action.cell] = false;
      state.hold[target] = tile;
      return { state, events };
    }

    case "wipe-board": {
      // Clear the play surface and pay with every helper charge in hand
      // (T-0564). Score, level, hold capacity, discoveries, shelf and run
      // history all stay; only the board, crumble, shores, hold and tray
      // go. Needs Level 3 and at least one charge, so a player with no
      // helpers left can't wipe over and over. Applies in debug too.
      if (!canWipe(state)) return { state: prev, events: [] };
      const spent = helperCharges(state);
      state.board.fill(null);
      state.crumb.fill(null);
      state.shored.fill(false);
      state.hold.fill(null);
      state.tray.fill(null);
      state.lastSnapshot = null;
      state.mv = 0;
      state.swaps = 0;
      state.clears = 0;
      state.hints = 0;
      state.shore = 0;
      state.pluck = 0;
      state.pulls = 0;
      // Redraws (T-0725) are a mission tool, not a board helper: a wipe
      // neither costs them nor counts them as a way out of a full board.
      events.push({ type: "wipe", spent });
      // Re-deal a fresh tray so the player has something to act on after
      // confirming the wipe.
      dealTray(dealerViewFromState(state, bundle));
      events.push({ type: "dealt" });
      return { state, events };
    }

    case "finish": {
      // Player-chosen end-of-run. Two legal paths:
      //  1. Score bank (endless / daily): any time after the player
      //     has scored, so they can lock in a high-watermark run instead of
      //     grinding until the board fills. For daily this is the only
      //     self-service way to bank a partial-manifest run (T-0332); the
      //     leaderboard orders partials below completions via
      //     `manifestFound DESC, turns ASC, duration_ms ASC`.
      //  2. "Last chance" state (any mode): no organic finishing move left
      //     but helpers still available. Lets the player bail without
      //     burning helpers — also the only `finish` path when score is 0.
      //
      // Guarded here so the UI can dispatch freely without re-checking.
      if (state.over) return { state: prev, events: [] };
      const lastChance =
        !hasOrganicFinishingMove(state, bundle) && hasHelperMove(state, bundle);
      const scoreBank = state.score > 0;
      if (!lastChance && !scoreBank) return { state: prev, events: [] };
      state.over = true;
      events.push({ type: "over" });
      return { state, events };
    }

    case "redraw-mission": {
      // T-0725: an endless missions game only; a challenge can't be redrawn.
      const old = state.missions?.[action.index];
      if (!old || old.challenge || (state.redraws ?? 0) <= 0) return { state: prev, events: [] };
      // Predicted on the device (T-0647): the new card is the server's to draw.
      if (state.rng.blind) throw new BlindRngError();
      // Dealt with the old card still on show, so it can't come straight back.
      const next = dealMission(state, bundle);
      if (!next) return { state: prev, events: [] };
      state.missions![action.index] = next;
      state.redraws = (state.redraws ?? 0) - 1;
      events.push({ type: "redraw", old: { ...old }, next: { ...next } });
      return { state, events };
    }

    case "pick-reward": {
      const r = state.levelReward?.[action.index];
      if (!r) return { state: prev, events: [] };
      takeReward(state, r, events);
      return { state, events };
    }

    case "undo": {
      // One-charge rewind of the last board-modifying action. Snapshot
      // captured in `place` / `drop-on` / `move`; blocked when the
      // previous turn produced a discovery (keeps daily collection
      // scope safe from unlock-then-undo). The restored state keeps
      // the charge counter minus one — undoing itself is not undoable.
      if (state.undos <= 0) return { state: prev, events: [] };
      if (!prev.lastSnapshot) return { state: prev, events: [] };
      const restored = cloneState(prev.lastSnapshot);
      restored.undos = prev.undos - 1;
      restored.lastSnapshot = null;
      return { state: restored, events: [] };
    }

    case "debug-toggle": {
      // Flip the debug flag. The only action that always works regardless
      // of current debug state — turning it on from the panel toggle.
      state.debug = !state.debug;
      return { state, events };
    }

    case "debug-deal": {
      // Place a specific tile into a tray slot. Overwrites whatever was
      // there. No cost, no re-deal; the player can swap afterwards if
      // they want the rest of the tray reshuffled too.
      if (!state.debug) return { state: prev, events: [] };
      if (action.slot < 0 || action.slot >= state.tray.length) {
        return { state: prev, events: [] };
      }
      if (!bundle.items.has(action.tile)) return { state: prev, events: [] };
      state.tray[action.slot] = action.tile;
      return { state, events };
    }

    case "debug-set-chapter": {
      // Jump straight to the requested age. Clears the board and tray,
      // then re-deals from the new age's pool — same path a real chapter-up
      // takes, minus the score bump. The chapter-up event is fired so the
      // UI's age-banner path still runs.
      if (!state.debug) return { state: prev, events: [] };
      const totalAges = bundle.theme.ages.length;
      const target = Math.max(0, Math.min(action.chapter, totalAges - 1));
      state.chapter = target;
      state.board.fill(null);
      state.tray.fill(null);
      state.crumb.fill(null);
      state.shored.fill(false);
      state.hold = Array(holdCapacity(target)).fill(null);
      state.choosing = null;
      state.lastSnapshot = null;
      dealTray(dealerViewFromState(state, bundle));
      // Debug jump mirrors a real chapter-up's grants so the UI toast
      // renders normally; admin-only path, never reached in prod play.
      const grants = helperGrants(target);
      applyHelperGrants(state, grants);
      events.push({ type: "chapter-up", chapter: target, sample: [], grants });
      events.push({ type: "dealt" });
      return { state, events };
    }

    case "debug-toggle-over": {
      if (!state.debug) return { state: prev, events: [] };
      state.over = !state.over;
      if (state.over) events.push({ type: "over" });
      return { state, events };
    }
  }
}

/** Clear `lastSnapshot` when a reduce path produced a discovery event,
 *  so a `discovery` fired by this turn can't be undone away later. */
function sealIfDiscovered(state: GameState, events: readonly Event[]): void {
  if (events.some((e) => e.type === "discovery")) {
    state.lastSnapshot = null;
  }
}

/* --- Convenience exports for the UI / tests --------------------------- */
export { playsInOne, playsInTwo };

/** Each starter of the same kind already down multiplies a tile's weight by this (T-0615). */
const STARTER_REPEAT_KIND_WEIGHT = 0.25;

/** Weight factor for a starter tile given the starters already picked (T-0615). */
function starterVariety(bundle: ThemeBundle, id: string, picked: readonly string[]): number {
  const kind = bundle.items.get(id)?.kind ?? "";
  let w = ROOT_KINDS.has(kind) ? ROOT_KIND_WEIGHT : 1;
  for (const p of picked) if ((bundle.items.get(p)?.kind ?? "") === kind) w *= STARTER_REPEAT_KIND_WEIGHT;
  return w;
}
