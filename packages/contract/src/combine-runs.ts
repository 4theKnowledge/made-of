/**
 * Combine run contract (server-authoritative runs, T-0175). The client runs
 * the same pure reducer locally and ships its action log; the server replays
 * every batch against the stored state and is the only writer of scores,
 * discoveries and `progress` rows.
 *
 * What the client is trusted with, by design
 * - The run's full `GameState`, including the RNG state (`rng`), the seed,
 *   and for dailies the core list (`manifest`) and bonus row (`bonus`): the
 *   board shows the daily's targets on its preview sheet, and the local
 *   reducer needs the seed and RNG to deal the same tiles the server will.
 *   The daily's "answer" (the recipes that make each target) is in the
 *   theme bundle the page ships, not in these responses.
 * - So the run state is typed loosely (`z.looseObject`) past the fields the
 *   client reads; its inner shape is the engine's business, pinned by the
 *   recorded-run fixtures (T-0499), not here.
 *
 * What the contract pins
 * - Every envelope is strict: a new field on a run response is a decision.
 * - Runs are owner-scoped. Another player's run id answers 404, never 401
 *   or 403, so ids can't be probed for existence.
 * - Writes to a run whose stored ENGINE_VERSION isn't the running one 409
 *   with `engineVersionMismatch: true` (checkpoint, and finish when the run
 *   isn't over). A finish on a run whose stored state is already over is
 *   rescued instead (T-0315): `rescued: "engine-version" | "event-count"`.
 * - `/runs/start` stamps the current ENGINE_VERSION on the row (not on the
 *   response; see the test file).
 *
 * Error bodies are typed below for the 409 reconcile paths, because the
 * client branches on them (`parseReconcile` in src/combine/useCombineRun.ts).
 */

import { z } from "zod";
import { DayKey, NonNegInt } from "./common";
import type { RouteMap } from "./route";

export const RunId = z.uuid();
/** The Combine reducer's ENGINE_VERSION a run was started on. */
export const EngineVersion = z.number().int().positive();
/** Every mode a run can have (Fast was removed entirely, T-0748). */
export const RunMode = z.enum(["endless", "daily"]);
/** The modes a new run can start in: the same. */
export const StartMode = RunMode;
/** `Date.toISOString()`. */
export const IsoTime = z.iso.datetime();

/** A tile on the board, tray or hold: an item id, or empty. */
const Slot = z.string().min(1).nullable();

/**
 * The serialised run state. Loose on purpose: the fields listed are the ones
 * the client and the leaderboard read; the rest (dealer bookkeeping, mission
 * clock, crumble counters, ...) belongs to the engine.
 */
export const RunState = z.looseObject({
  theme: z.string().min(1),
  mode: RunMode,
  daily: DayKey.nullable(),
  n: z.number().int().positive(),
  rng: z.unknown(),
  board: z.array(Slot),
  tray: z.array(Slot),
  hold: z.array(Slot),
  score: z.number().nonnegative(),
  made: NonNegInt,
  moves: NonNegInt,
  chapter: NonNegInt,
  found: z.array(z.string()),
  over: z.boolean(),
  manifest: z.array(z.string()).nullable(),
  manifestFound: z.array(z.string()),
  bonus: z.array(z.string()).nullable(),
  bonusFound: z.array(z.string()),
  coreTurns: NonNegInt.nullable(),
});

/** Reducer events, for the UI and audio. Shape is the engine's. */
export const RunEvent = z.looseObject({ type: z.string().min(1) });

const TileSource = z.enum(["tray", "hold"]);
const Cell = NonNegInt;

/**
 * One player action, as `validateActionShape` accepts it. The route only
 * checks `type` today; the per-action fields are what the reducer reads.
 * `debug-*` actions are replay-rejected (422) unless the caller is an admin.
 */
export const RunAction = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("new-game"),
    theme: z.string(),
    mode: RunMode,
    daily: DayKey.nullable(),
    size: z.number().int(),
    seed: z.number().int().optional(),
    manifest: z.array(z.string()).nullable().optional(),
    manifestPartnerBias: z.number().nullable().optional(),
    bonus: z.array(z.string()).nullable().optional(),
  }),
  z.strictObject({ type: z.literal("place"), slot: NonNegInt, cell: Cell, source: TileSource.optional() }),
  z.strictObject({ type: z.literal("drop-on"), slot: NonNegInt, cell: Cell, source: TileSource.optional() }),
  z.strictObject({ type: z.literal("choose"), outputIndex: NonNegInt }),
  z.strictObject({ type: z.literal("cancel-choice") }),
  z.strictObject({ type: z.literal("swap") }),
  z.strictObject({ type: z.literal("clear"), cell: Cell }),
  z.strictObject({ type: z.literal("hint") }),
  z.strictObject({ type: z.literal("move"), from: Cell, to: Cell }),
  z.strictObject({ type: z.literal("promote"), cell: Cell }),
  z.strictObject({ type: z.literal("shore"), cell: Cell }),
  z.strictObject({ type: z.literal("unshore"), cell: Cell }),
  z.strictObject({ type: z.literal("hold"), slot: NonNegInt }),
  z.strictObject({ type: z.literal("pluck-hold"), cell: Cell }),
  z.strictObject({ type: z.literal("pull"), item: z.string().min(1) }),
  z.strictObject({ type: z.literal("wipe-board") }),
  z.strictObject({ type: z.literal("pick-reward"), index: NonNegInt }),
  z.strictObject({ type: z.literal("redraw-mission"), index: NonNegInt }),
  z.strictObject({ type: z.literal("finish") }),
  z.strictObject({ type: z.literal("undo") }),
  z.strictObject({ type: z.literal("debug-toggle") }),
  z.strictObject({ type: z.literal("debug-deal"), slot: NonNegInt, tile: z.string() }),
  z.strictObject({ type: z.literal("debug-set-chapter"), chapter: NonNegInt }),
  z.strictObject({ type: z.literal("debug-toggle-over") }),
]);

/** A batch of actions after `baseEventCount`. Over 100 is a 413. */
const ActionBatch = z.array(RunAction).max(100);

/** One item as a thin client draws it (T-0547): never recipes. */
export const MoveItem = z.strictObject({
  name: z.string().min(1),
  slug: z.string(),
  tier: z.enum(["F", "N", "M", "C", "P", "S"]),
  kind: z.string().min(1),
  symbol: z.string().nullable(),
  tool: z.literal(true).optional(),
  /** The sub-kind and its label, when the item has one (T-0813). */
  subkind: z.string().min(1).optional(),
  subkindLabel: z.string().min(1).optional(),
});

/** The client view a thin client (the native app, D14) draws: the run
 *  state minus rng, seed, the undo snapshot and dealer bookkeeping, plus
 *  `canUndo`. Loose past what the board reads, like `RunState`. */
/** The open picker, cut down to what it shows (T-0557): an output only once known, ingredients only for the "which recipe" picker. */
const ThinChoosing = z.strictObject({
  kind: z.enum(["outputs", "ingredients"]),
  cancellable: z.boolean(),
  mult: z.number(),
  cells: z.array(NonNegInt),
  optionCells: z.array(z.array(NonNegInt)).optional(),
  options: z.array(z.strictObject({ out: z.string().nullable(), all: z.array(z.string()) })),
});

export const ThinState = z.looseObject({
  choosing: ThinChoosing.nullable().optional(),
  theme: z.string().min(1),
  mode: RunMode,
  board: z.array(Slot),
  tray: z.array(Slot),
  hold: z.array(Slot),
  score: z.number().nonnegative(),
  moves: NonNegInt,
  over: z.boolean(),
  canUndo: z.boolean(),
  /** History id → the level it was first had at (T-0580). Absent on runs
   *  saved before it; items had before then have no entry. */
  historyLevel: z.record(z.string(), z.number().int().positive()).optional(),
  /** History id → the turn (`moves`) it was first had on (T-0692). Absent
   *  on runs saved before it. */
  historyTurn: z.record(z.string(), z.number().int().nonnegative()).optional(),
  /** Points by source (T-0716): sums to `score` for games started since.
   *  Absent on runs saved before it. */
  scoreBy: z.record(z.string(), z.number().int()).optional(),
  /** The level a head-start game began at (T-0723). Absent = 1. */
  startLevel: z.number().int().positive().optional(),
  /** Redraw charges (T-0725). Endless missions games only. */
  redraws: NonNegInt.optional(),
  /** Missions finished in a row (T-0722). Absent before engine 17. */
  missionStreak: z.number().int().nonnegative().optional(),
  /** The level's focus, a kind or sub-kind code (T-0839). Absent before engine 22. */
  focus: z.string().min(1).nullable().optional(),
  /** Level-up rewards on offer (T-0720): pick one with `pick-reward`. */
  levelReward: z
    .array(
      z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("helpers"), helper: z.enum(["mv", "swap", "clear", "hint", "shore", "pluck", "pull"]), n: z.number().int().positive() }),
        z.strictObject({ kind: z.literal("time"), turns: z.number().int().positive() }),
        z.strictObject({ kind: z.literal("points"), points: z.number().int().nonnegative() }),
        z.strictObject({ kind: z.literal("life") }),
        z.strictObject({ kind: z.literal("redraw"), n: z.number().int().positive() }),
      ]),
    )
    .nullable()
    .optional(),
});

/** Drop-target glow per tray/hold tile and the promotable cells. */
export const ThinAffordances = z.strictObject({
  targets: z.record(z.string(), z.record(z.string(), z.looseObject({}))),
  promote: z.array(NonNegInt),
  /** Board cell → promote outputs, when more than one (T-0557). */
  promoteN: z.record(z.string(), NonNegInt),
  /** Recipes whose ingredients are all in play; `out` only once made this run (T-0557). */
  ready: z.array(
    z.strictObject({
      id: z.string(),
      out: z.string().nullable(),
      board: z.array(NonNegInt),
      tray: z.array(NonNegInt),
      hold: z.array(NonNegInt),
    }),
  ),
  /** Per tray/hold tile, the occupied cells a drop would combine on: the drag ghost's verdict (T-0557). */
  onOk: z.record(z.string(), z.array(NonNegInt)),
  /** Kind and ship mission id → up to five items the player already knows
   *  that would count: this run's finds and their collection only (T-0594). */
  missionExamples: z.record(z.string(), z.array(z.string())),
  /** Make-mission target id → its fact, for the mission's item card (T-0610).
   *  Optional so an app can talk to a server from before it. */
  missionFacts: z.record(z.string(), z.string()).optional(),
});

/** `?view=thin` (T-0557): the web's /runs/start and /runs/[id]/finish answer
 *  with the full state its local reducer needs; the app asks for the client
 *  view instead. */
export const ThinViewQuery = z.object({ view: z.literal("thin").optional() });

export const RunStart = {
  query: ThinViewQuery,
  body: z.strictObject({
    mode: StartMode,
    theme: z.string().min(1),
    /** The player's local day; must be open somewhere (T-0436). Daily only. */
    dailyKey: DayKey.optional(),
    /** End the slot's active run and mint a fresh one. */
    restart: z.boolean().optional(),
    /** Endless only, signed in (T-0723): begin at this level, one of
     *  `startLevels(best)`. Beyond the player's best is 403 `start_level_locked`. */
    startLevel: z.number().int().positive().optional(),
  }),
  response: z.union([
    z.strictObject({
      runId: RunId,
      seed: z.number().int(),
      state: RunState,
      eventCount: NonNegInt,
      epoch: z.number().int().positive(),
      startedAt: IsoTime.nullable(),
      /** True when an active run for the slot was returned instead of a new one. */
      resumed: z.boolean(),
      /** The run's ENGINE_VERSION (T-0578): which reducer a resumed run expects. */
      engineVersion: EngineVersion,
    }),
    /** `?view=thin`: no seed; the client view, its affordances and items. */
    z.strictObject({
      runId: RunId,
      eventCount: NonNegInt,
      epoch: z.number().int().positive(),
      startedAt: IsoTime.nullable(),
      resumed: z.boolean(),
      engineVersion: EngineVersion,
      state: ThinState,
      affordances: ThinAffordances,
      items: z.record(z.string(), MoveItem),
      /** Endless score season (T-0459): the app keys its device best by it. */
      scoreSeason: z.number().int().positive(),
    }),
  ]),
};

/** One active run as "continue a run" shows it (T-0578): no seed and no
 *  state (D14), just enough to label the row and resume the slot. */
export const RunSummary = z.strictObject({
  runId: RunId,
  mode: RunMode,
  theme: z.string().min(1),
  dailyKey: DayKey.nullable(),
  score: z.number().nonnegative(),
  moves: NonNegInt,
  /** Daily only: core items found and the core list's size. */
  found: NonNegInt.nullable(),
  of: NonNegInt.nullable(),
  engineVersion: EngineVersion,
  startedAt: IsoTime.nullable(),
  updatedAt: IsoTime,
});

export const RunsActive = {
  /** `?view=thin` (T-0578): summaries only, never seed or state. */
  query: ThinViewQuery,
  response: z.union([
    z.strictObject({ runs: z.array(RunSummary) }),
    z.strictObject({
      runs: z.array(
        z.strictObject({
          runId: RunId,
          mode: RunMode,
          theme: z.string().min(1),
          dailyKey: DayKey.nullable(),
          seed: z.number().int(),
          state: RunState,
          eventCount: NonNegInt,
          epoch: z.number().int().positive(),
          startedAt: IsoTime.nullable(),
          updatedAt: IsoTime,
        }),
      ),
    }),
  ]),
};

export const RunsStaleDaily = {
  /** The player's local today; must be open, else UTC today. */
  query: z.object({ today: DayKey.optional() }),
  /** Totals for the "save yesterday's daily?" prompt; never the full state. */
  response: z.strictObject({
    run: z
      .strictObject({
        runId: RunId,
        dailyKey: DayKey,
        theme: z.string().min(1),
        score: z.number().nonnegative(),
        moves: NonNegInt,
        made: NonNegInt,
        manifestFound: NonNegInt,
        manifestSize: NonNegInt,
      })
      .nullable(),
  }),
};

export const RunCheckpoint = {
  body: z.strictObject({ baseEventCount: NonNegInt, actions: ActionBatch }),
  response: z.strictObject({
    state: RunState,
    eventCount: NonNegInt,
    epoch: z.number().int().positive(),
    events: z.array(RunEvent),
    appliedCount: NonNegInt,
  }),
};

/** 409 from /checkpoint. The client reconciles to `state` (or restarts). */
export const CheckpointConflict = z.union([
  z.strictObject({
    error: z.literal("run not active"),
    status: z.enum(["ended", "invalidated"]),
    epoch: z.number().int().positive(),
  }),
  z.strictObject({
    error: z.literal("engine version mismatch"),
    engineVersionMismatch: z.literal(true),
    serverEventCount: NonNegInt,
    state: RunState,
    epoch: z.number().int().positive(),
  }),
  z.strictObject({
    error: z.literal("event count mismatch"),
    serverEventCount: NonNegInt,
    state: RunState,
    epoch: z.number().int().positive(),
  }),
]);

/** 422 from /checkpoint or /finish: an action the replay refused. */
export const ReplayRefused = z.object({ error: z.string(), at: NonNegInt });

/** With `?view=thin` every `state` from /finish is the client view. */
const FinishState = z.union([RunState, ThinState]);

export const RunFinish = {
  query: ThinViewQuery,
  body: z.strictObject({
    baseEventCount: NonNegInt,
    /** Trailing actions that end the run; may be empty. */
    actions: ActionBatch,
    /** Fallback only: a daily's time comes from the server's `startedAt`. */
    durationMs: NonNegInt.max(24 * 60 * 60 * 1000).optional(),
  }),
  response: z.union([
    /** Replayed to `over` and banked. */
    z.strictObject({
      state: FinishState,
      eventCount: NonNegInt,
      events: z.array(RunEvent),
      ended: z.literal(true),
      /** Server-timed for a daily (from start-daily), null otherwise. */
      durationMs: NonNegInt.nullable(),
    }),
    /** T-0315: the stored state was already over; banked from it. */
    z.strictObject({
      state: FinishState,
      eventCount: NonNegInt,
      ended: z.literal(true),
      rescued: z.enum(["engine-version", "event-count"]),
    }),
    /** Idempotent repeat on a run that is no longer active. */
    z.strictObject({ state: FinishState, eventCount: NonNegInt, alreadyEnded: z.literal(true) }),
  ]),
};

/** 409 from /finish when the stored state isn't over (so nothing to rescue). */
export const FinishConflict = z.union([
  z.strictObject({
    error: z.literal("engine version mismatch"),
    engineVersionMismatch: z.literal(true),
    serverEventCount: NonNegInt,
    state: FinishState,
  }),
  z.strictObject({
    error: z.literal("event count mismatch"),
    serverEventCount: NonNegInt,
    state: FinishState,
  }),
]);

export const RunFinalizeLegacy = {
  body: z.strictObject({
    /** The client's local state. Accepted for older clients and ignored:
     *  the server banks its own last checkpoint (T-0517). */
    state: z.unknown().optional(),
    durationMs: NonNegInt.optional(),
  }),
  response: z.union([
    z.strictObject({
      finalized: z.literal(true),
      progressWritten: z.boolean(),
      /** The run's stored (old) engine version, stamped on the progress row. */
      engineVersion: z.number().int().positive(),
    }),
    z.strictObject({ alreadyEnded: z.literal(true) }),
  ]),
};

export const RunFinalizeStale = {
  body: z.strictObject({ action: z.enum(["save", "discard"]), today: DayKey.optional() }),
  response: z.union([
    z.strictObject({
      ended: z.literal(true),
      progressWritten: z.boolean(),
      discoveriesWritten: z.boolean(),
      dailyKey: DayKey,
    }),
    z.strictObject({ ended: z.literal(true), progressWritten: z.literal(false) }),
    z.strictObject({ alreadyEnded: z.literal(true) }),
  ]),
};

export const RunStartDaily = {
  response: z.strictObject({ runId: RunId, startedAt: IsoTime.nullable() }),
};

/** Device prediction (T-0647): a run's state as the app gets it. The rng
 *  is always blinded; the seed never leaves the server. */
const BlindRng = z.strictObject({ rs: z.literal(0), blind: z.literal(true) });
const PredictState = z.looseObject({ rng: BlindRng, lastSnapshot: z.looseObject({ rng: BlindRng }).nullable() });
/** The recipes within reach of the tiles in play, a few chain steps out,
 *  and the items they name; `ix` is the recipe's place in the theme's order. */
const PredictKit = z.strictObject({
  recipes: z.array(z.looseObject({ id: z.string(), out: z.string(), all: z.array(z.string()), ix: NonNegInt })),
  items: z.array(z.looseObject({ id: z.string() })),
  tools: z.array(z.string()),
  terminal: z.array(z.string()),
});

/**
 * One move applied on the server (T-0528): the app's thin-client board
 * (T-0547), open to players since T-0586 (owner-checked, rate-limited).
 * The web client doesn't use it.
 */
export const RunMove = {
  body: z.strictObject({
    /** The run's event count after this action (stored count + 1). */
    seq: z.number().int().positive(),
    action: RunAction,
    /** Whole client view instead of a diff. */
    full: z.boolean().optional(),
    /** Device prediction (T-0647): add pdiff and kit to the answer. */
    predict: z.boolean().optional(),
  }),
  response: z.looseObject({
    seq: NonNegInt,
    noop: z.boolean(),
    events: z.array(RunEvent),
    /** Items new to the view since the last move (T-0547). */
    items: z.record(z.string(), MoveItem),
    /** Per discovered item: first-ever in the run's scope, and its fact (T-0557). */
    discoveries: z
      .record(z.string(), z.strictObject({ firstLifetime: z.boolean(), fact: z.string().nullable() }))
      .optional(),
    timings: z.record(z.string(), z.number()),
    /** predict: true (T-0647): the change to the blinded state; an undo
     *  snapshot that is just the state before reads "prev". */
    pdiff: z.strictObject({ set: z.record(z.string(), z.unknown()), unset: z.array(z.string()) }).optional(),
    /** predict: true: the kit's new recipes and items. */
    kit: PredictKit.optional(),
  }),
};

/** Open since T-0586 (was dev only, T-0547): the run's current client view, for a thin client to
 *  draw after /runs/start. Never the rng, seed or recipes, except the
 *  prediction kit with ?predict=1 (T-0647). */
export const RunMoveView = {
  query: z.strictObject({ predict: z.literal("1").optional() }),
  response: z.strictObject({
    seq: NonNegInt,
    /** The client view: the run state minus rng, seed, the undo snapshot
     *  and dealer bookkeeping, plus `canUndo`. */
    state: ThinState,
    affordances: ThinAffordances,
    /** Every item id in the view, keyed by id. */
    items: z.record(z.string(), MoveItem),
    startedAt: IsoTime.nullable(),
    /** Endless score season (T-0459), for the device best's key. */
    scoreSeason: z.number().int().positive(),
    /** ?predict=1 (T-0647): the run's state, rng blinded. */
    pstate: PredictState.optional(),
    /** ?predict=1: the whole kit for the board. */
    kit: PredictKit.optional(),
    /** ?predict=1: the player's collection in the run's scope (for "first-ever"). */
    scopeKnown: z.array(z.string()).optional(),
    /** ?predict=1: the theme's meta, for the app's kit bundle. */
    theme: z.looseObject({ k: z.string() }).optional(),
  }),
};

/** T-0645, deprecated by T-0647: moves an app on the T-0645 update
 *  already played, replayed by the server. Kept so those runs can still
 *  bank; nothing current sends it. */
export const RunMoves = {
  body: z.strictObject({
    /** The stored seq the batch starts from. */
    from: NonNegInt,
    actions: z.array(RunAction).min(1).max(64),
    /** The client's state fingerprint after the batch. */
    hash: z.string().optional(),
  }),
  response: z.strictObject({
    seq: NonNegInt,
    /** The server's state fingerprint after the batch. */
    hash: z.string(),
    /** The client's hash differed: `state` is the server's, to adopt. */
    diverged: z.boolean(),
    over: z.boolean(),
    state: RunState.optional(),
    /** A retried batch answered from the first one. */
    replayed: z.literal(true).optional(),
  }),
};

/** Open since T-0586 (was dev only, T-0557): the detail card for one item in a run, revealing
 *  only what the player has earned (the web card's rules). */
export const RunItemDetail = {
  query: z.object({ item: z.string().min(1) }),
  response: z.strictObject({
    item: z.strictObject({
      id: z.string().min(1),
      name: z.string().min(1),
      slug: z.string(),
      tier: z.enum(["F", "N", "M", "C", "P", "S"]),
      kind: z.string().min(1),
      subkind: z.string().min(1).optional(),
      subkindLabel: z.string().min(1).optional(),
      symbol: z.string().nullable(),
      fact: z.string().nullable(),
    }),
    /** Found this run or in the player's collection for the run's scope. */
    known: z.boolean(),
    /** Known recipes only (every ingredient known or raw). */
    /** recipeId: the authored row, for reactions (null for a run recipe the bundle no longer has). */
    recipes: z.array(z.strictObject({ all: z.array(z.string()), used: z.boolean(), made: z.boolean(), recipeId: z.string().nullable() })),
    /** The knowledge base's story when no recipe can be shown. */
    lore: z.array(z.string()).nullable(),
    /** Found outputs this goes into (up to six), and how many are still hidden. */
    goesInto: z.array(z.string()),
    goesIntoMore: NonNegInt,
    /** Every neighbour is known, so Explore can't spoil a discovery. */
    canExplore: z.boolean(),
    /** The item page's code when `canExplore` (and the item is public), else null. */
    code: z.string().min(1).nullable(),
    /** History pull for this item, when it can be pulled; `blocked` says why not now. */
    pull: z.strictObject({ left: NonNegInt, blocked: z.string().nullable() }).nullable(),
    items: z.record(z.string(), MoveItem),
  }),
};

const CardLink = z.strictObject({
  /** The far item: a recipe's part, or what the item depends on or comes from. */
  item: z.string().min(1),
  /** "made from", "made with", "depends on", "comes from", "evolved from". */
  word: z.string().min(1),
  confidence: z.enum(["established", "strong", "debated", "hypothesis"]),
  /** Withheld (null) when it names something the player hasn't found. */
  note: z.string().nullable(),
  evidence: z.array(
    z.strictObject({
      type: z.string(),
      stance: z.string(),
      /** Withheld (null) when it names something the player hasn't found. */
      summary: z.string().nullable(),
      sources: z.array(
        z.strictObject({ title: z.string(), authors: z.string().nullable(), year: z.number().int().nullable(), url: z.string().nullable(), kind: z.string() }),
      ),
    }),
  ),
});

/** T-0762: the detail card's Evidence view for one item in a run, by the card's rules (only
 *  recipes it shows, only links to found things, never a canary; text that names an unfound
 *  item withheld). */
export const RunItemEvidence = {
  query: z.object({ item: z.string().min(1) }),
  response: z.strictObject({
    item: z.string().min(1),
    known: z.boolean(),
    recipes: z.array(z.strictObject({ recipeId: z.string().min(1), all: z.array(z.string()), used: z.boolean(), links: z.array(CardLink) })),
    /** The item's own links (depends on, comes from) to found items. */
    links: z.array(CardLink),
    /** How many summaries were withheld. */
    withheld: NonNegInt,
    items: z.record(z.string(), MoveItem),
  }),
};

/** Open since T-0586 (was dev only, T-0557): the collection book for a run's theme. Finds are
 *  named; the rest are only counted. */
export const RunBook = {
  response: z.strictObject({
    theme: z.strictObject({ code: z.string().min(1), name: z.string().min(1) }),
    total: NonNegInt,
    got: NonNegInt,
    kinds: z.array(z.strictObject({ kind: z.string(), total: NonNegInt, found: z.array(z.string()), all: z.array(z.string()) })),
    /** Item id → first found (epoch ms). */
    foundAt: z.record(z.string(), z.number()),
    /** Found this run. */
    thisRun: z.array(z.string()),
    madeCounts: z.record(z.string(), z.number()),
    /** Found item → recipes made of those it can see (the book's mastery badges). */
    mastery: z.record(z.string(), z.strictObject({ made: NonNegInt, available: NonNegInt, mastered: z.boolean() })),
    /** Outputs only, for the end card's "N of M things discovered" line. */
    discovered: z.strictObject({ got: NonNegInt, total: NonNegInt, theme: z.string().min(1) }),
    items: z.record(z.string(), MoveItem),
    signedIn: z.boolean(),
  }),
};

/** Open since T-0586 (was dev only, T-0557): one replay of the guided tutorial for the thin
 *  client, on the tutorial's fixed bundle. Stateless. */
const TutorialEntry = z.union([
  z.strictObject({ action: RunAction }),
  z.strictObject({ signal: z.string().min(1), item: z.string().nullable().optional() }),
  z.strictObject({ next: z.literal(true) }),
]);
export const CombineTutorial = {
  body: z.strictObject({
    lesson: z.number().int().nonnegative(),
    log: z.array(TutorialEntry).max(80),
    /** Add this item's detail card. */
    item: z.string().min(1).optional(),
    /** Add the collection book. */
    book: z.boolean().optional(),
  }),
  response: z.strictObject({
    /** Entries accepted: the client's next log length. */
    seq: NonNegInt,
    noop: z.boolean(),
    /** The last entry was off the rails: nothing changed. */
    rejected: z.boolean(),
    /** The last entry finished the lesson. */
    complete: z.boolean(),
    events: z.array(RunEvent),
    diff: z.strictObject({ set: z.record(z.string(), z.unknown()), unset: z.array(z.string()) }),
    /** The whole client view (a lesson's mode is "tutorial"). */
    state: ThinState.extend({ mode: z.literal("tutorial") }),
    affordances: ThinAffordances,
    items: z.record(z.string(), MoveItem),
    hint: z.looseObject({}).optional(),
    discoveries: z
      .record(z.string(), z.strictObject({ firstLifetime: z.boolean(), fact: z.string().nullable() }))
      .optional(),
    tutorial: z.strictObject({
      lesson: NonNegInt,
      title: z.string().min(1),
      lessons: z.array(z.string().min(1)),
      step: NonNegInt,
      steps: z.number().int().positive(),
      tip: z.string().min(1),
      spot: z.string().nullable(),
      hl: z.strictObject({
        board: z.array(NonNegInt),
        tray: z.array(NonNegInt),
        hold: z.array(NonNegInt),
        history: z.array(z.string()),
      }),
      menu: z.string().nullable(),
      next: z.string().nullable(),
      signal: z.string().nullable(),
      item: z.string().nullable(),
      demo: z.boolean(),
      back: z.array(NonNegInt),
    }),
    detail: RunItemDetail.response.optional(),
    book: RunBook.response.optional(),
  }),
};

export const combineRunRoutes = {
  "POST /api/combine/tutorial": {
    auth: "none",
    ...CombineTutorial,
    limiter: "combineMove",
    notes:
      "Open since T-0586 (was dev only); rate-limited per IP (combineMoveBurst 20/s, combineMove 300/min). Replays the guided tutorial's log for one lesson on the web tutorial's reducer, rails and steps, on its fixed bundle; no identity, nothing stored. 400 for a bad log or one the rails couldn't have produced (only the last entry may be refused: rejected: true).",
  },
  "GET /api/combine/runs/[id]/move": {
    auth: "player",
    ...RunMoveView,
    notes:
      "The app's board (T-0547; open since T-0586). ?predict=1 (T-0647) adds pstate (rng blinded), the whole kit, scopeKnown and the theme meta. 404 for someone else's run. The run's client view (no rng, seed or recipes), seq, affordances and items. 409 on an ended run or stale engine.",
  },
  "POST /api/combine/runs/[id]/move": {
    auth: "player",
    ...RunMove,
    limiter: "combineMove",
    notes:
      "The app's board (T-0528; open since T-0586). predict: true (T-0647) adds pdiff (the blinded state's change) and kit (new recipes within reach of the tiles in play) for the app's device prediction. 404 for someone else's run; 429 with Retry-After past 20 moves a second or 300 a minute per owner + IP. Applies one action server-side; Server-Timing header. 409 on a seq that isn't next (same seq + same action as the last move replays its answer).",
  },
  "POST /api/combine/runs/[id]/moves": {
    auth: "player",
    ...RunMoves,
    limiter: "combineMove",
    notes:
      "Deprecated (T-0647): only the T-0645 app update sends it. Up to 64 moves the app already played, replayed from the server's stored state and saved once; refused moves are skipped as /move skips them. The server's state stays the record: a client hash that differs gets diverged: true and the server's state. A retried batch (same from and actions) gets the first answer; any other from than the stored seq is a 409 with expected. 429 past combineMoveBurst/combineMove per owner + IP.",
  },
  "GET /api/combine/runs/[id]/item": {
    auth: "player",
    ...RunItemDetail,
    notes:
      "Open since T-0586. The detail card for one item in the caller's run: recipes and neighbours only as far as the player has found them. 400 without ?item, 404 for an item outside the theme, 409 on an invalidated run or stale engine.",
  },
  "GET /api/combine/runs/[id]/evidence": {
    auth: "player",
    ...RunItemEvidence,
    notes:
      "T-0762. The detail card's Evidence view: for an item the player knows, the links of the recipes the card shows and the item's own depends-on and comes-from links to found items, with evidence and sources. Never a canary. A summary or note that names an unfound theme item is null. 400 without ?item, 404 for an item outside the theme or someone else's run, 409 on an invalidated run or stale engine.",
  },
  "GET /api/combine/runs/[id]/book": {
    auth: "player",
    ...RunBook,
    notes:
      "Open since T-0586; owner only. The collection book for the run's theme and scope: finds named, the rest counted per kind.",
  },
  "POST /api/combine/runs/start": {
    auth: "player",
    ...RunStart,
    notes:
      "Mints the anonymous player cookie when there's no identity, so it never 401s. Resumes the (mode, theme, day) slot's active run unless restart. ?view=thin answers with the client view, affordances, items and scoreSeason instead of seed and state (T-0557). Dev only: x-dev-seed with x-dev-key pins a non-daily seed. Stamps ENGINE_VERSION on the row. 400 bad body or closed day; 409 { reason: 'empty_manifest' } for a daily without a list.",
  },
  "GET /api/combine/runs/active": {
    auth: "optional",
    ...RunsActive,
    notes:
      "No identity: { runs: [] } and no cookie set. Stale-engine runs are invalidated on read and left out. ?view=thin (T-0578): RunSummary rows, no seed or state.",
  },
  "GET /api/combine/runs/stale-daily": {
    auth: "optional",
    ...RunsStaleDaily,
    notes: "Signed-in owners only; anonymous or no identity get { run: null }.",
  },
  "POST /api/combine/runs/[id]/checkpoint": {
    auth: "player",
    ...RunCheckpoint,
    limiter: "combineRun",
    notes:
      "404 for an unknown or someone else's run. 409 CheckpointConflict on ended run, stale engine or base mismatch. 413 over 100 actions. 422 ReplayRefused.",
  },
  "POST /api/combine/runs/[id]/finish": {
    auth: "player",
    ...RunFinish,
    limiter: "combineRun",
    notes:
      "Writes the progress row (signed in only) from server-replayed totals. 409 FinishConflict; 422 when the replay doesn't end the run. ?view=thin: every state is the client view (T-0557).",
  },
  "POST /api/combine/runs/[id]/finalize-legacy": {
    auth: "player",
    ...RunFinalizeLegacy,
    limiter: "combineRun",
    notes: "Stale-engine runs only (400 for a current one). Banks the last server checkpoint, never the client's claimed state.",
  },
  "POST /api/combine/runs/[id]/finalize-stale": {
    auth: "player",
    ...RunFinalizeStale,
    limiter: "combineRun",
    notes: "Prior-day daily runs only (400 otherwise). Save banks the stored state on the run's own day.",
  },
  "POST /api/combine/runs/[id]/start-daily": {
    auth: "player",
    ...RunStartDaily,
    limiter: "combineRun",
    notes: "Stamps startedAt once (idempotent). No body.",
  },
} satisfies RouteMap;
