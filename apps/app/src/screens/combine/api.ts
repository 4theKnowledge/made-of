/**
 * Combine API for the native board (T-0547). The engine runs on the server
 * (D14): the app starts or resumes a run, loads its client view, sends one
 * action per request to the move endpoint and applies the diff it returns.
 * It never holds the theme's recipes, the seed or the RNG, and never works
 * out a score or a recipe itself.
 *
 * Identity is the web's: a signed-in session cookie, or for guests the
 * signed `madeof_anon` cookie that /runs/start mints. `apiFetch` keeps
 * them by hand on native (lib/cookies.ts); web uses the browser's jar.
 *
 * Types mirror packages/contract/src/combine-runs.ts (RunStart, RunMove,
 * RunMoveView, RunFinish) and the engine's view, by hand: the view is the
 * engine's business (loose in the contract), so only the fields drawn
 * here are typed.
 */
import { apiBase } from '@/lib/api';
import { apiFetch } from '@/lib/cookies';
import { signInRequired } from '@/lib/sign-in';
import type { Tier } from '@/constants/theme';

import type { DailyIntroRecord, LevelReward, ScoreSource } from './core';

/** The modes a run can start in. */
export type RunMode = 'endless' | 'daily';
export type TileSource = 'tray' | 'hold';

/** One item as the board draws it. Never recipes. */
export interface CatalogItem {
  name: string;
  slug: string;
  tier: Tier;
  kind: string;
  symbol: string | null;
  /** Used as a tool somewhere: the tray's "tool" badge. */
  tool?: true;
  /** The sub-kind and its label ("Toy"), when the item has one (T-0813). */
  subkind?: string;
  subkindLabel?: string;
}

/** One line of the run's mission history (engine MissionLogEntry). */
export interface MissionLogEntry {
  kind: Mission['kind'];
  target: string | null;
  need: number;
  /** True if finished, false if it ran out of turns. */
  ok: boolean;
  /** The turn it ended on. */
  at: number;
}

export interface Mission {
  id: number;
  kind: 'make' | 'kind' | 'ship' | 'chain' | 'fresh';
  target: string | null;
  need: number;
  have: number;
  reward: number;
  helper: 'swaps' | 'hints' | 'pulls' | 'mv' | null;
  dealtAt: number;
  turns: number | null;
  /** A challenge level's one card (T-0724). */
  challenge?: true;
  /** Make cards: how many makes the target is from what the player had
   *  when it was dealt (T-0839). Absent before engine 22. */
  depth?: number;
}

/** One picker option, as the server cuts it down (T-0557): the output
 *  only once known, the ingredients only for the "which recipe" picker. */
export interface ChoiceOption {
  out: string | null;
  all: string[];
}

export interface Choosing {
  options: ChoiceOption[];
  cells: number[];
  cancellable: boolean;
  kind: 'outputs' | 'ingredients';
  mult: number;
  optionCells?: number[][];
}

export interface CrumbleCounter {
  id: string;
  n: number;
  warn?: number;
}

/** The run's client view: the state minus rng, seed and dealer internals. */
export interface CombineView {
  theme: string;
  mode: RunMode | 'tutorial';
  daily: string | null;
  n: number;
  board: (string | null)[];
  tray: (string | null)[];
  hold: (string | null)[];
  score: number;
  made: number;
  longest: number;
  moves: number;
  found: string[];
  madeCounts: Record<string, number>;
  history: string[];
  /** History id → level first had at (T-0580); absent on older runs. */
  historyLevel?: Record<string, number>;
  /** History id → turn first had on (T-0692); absent on older runs. */
  historyTurn?: Record<string, number>;
  /** Points by source (T-0716); absent on older runs. */
  scoreBy?: Partial<Record<ScoreSource, number>>;
  shelf: string[];
  chapter: number;
  crumb: (CrumbleCounter | null)[];
  shored: boolean[];
  choosing: Choosing | null;
  swaps: number;
  clears: number;
  hints: number;
  mv: number;
  shore: number;
  pluck: number;
  pulls: number;
  undos: number;
  canUndo: boolean;
  over: boolean;
  newBest: boolean;
  manifest: string[] | null;
  manifestFound: string[];
  bonus: string[] | null;
  bonusFound: string[];
  coreTurns: number | null;
  missions: Mission[] | null;
  missionsDone: number;
  /** Finished and missed missions, oldest first (capped by the engine); the Journey sheet's log (T-0610). */
  missionLog?: MissionLogEntry[];
  levelProgress: number;
  lives: number | null;
  /** The level a head-start game began at (T-0723). Absent = 1. */
  startLevel?: number;
  /** Redraw charges (T-0725): endless missions games only. */
  redraws?: number;
  /** The level's focus, a kind or sub-kind code (T-0839): its missions
   *  lean towards it. Absent before engine 22; null on a level with none. */
  focus?: string | null;
  /** Missions finished in a row (T-0722). Absent before engine 17. */
  missionStreak?: number;
  /** Level-up rewards on offer (T-0720): the sheet makes the player pick. */
  levelReward?: LevelReward[] | null;
}

/** Per-cell drop preview for a tray or hold tile (the web's `Preview`). */
export interface Preview {
  out?: string;
  on?: boolean;
  n?: number;
}

export interface Affordances {
  /** `"tray:0"` → cell → preview: where that tile makes something known. */
  targets: Record<string, Record<string, Preview>>;
  /** Board cells a tap transforms (one-ingredient recipes). */
  promote: number[];
  /** Board cell → how many things it promotes into, when more than one. */
  promoteN?: Record<string, number>;
  /** Recipes whose ingredients are all in play (the recipes button). */
  ready?: ReadyRecipe[];
  /** `"tray:0"` → occupied cells a drop would combine on: the drag tile's ✓ / ✕. */
  onOk?: Record<string, number[]>;
  /** Kind and ship mission id → up to five things the player already knows
   *  that would count (the web's Journey sheet, T-0594). Never anything undiscovered. */
  missionExamples?: Record<string, string[]>;
  /** Make-mission target id → its fact, for the mission's item card (T-0610). */
  missionFacts?: Record<string, string>;
}

export interface ReadyRecipe {
  id: string;
  /** Only once made this run; otherwise the chip shows "?". */
  out: string | null;
  board: number[];
  tray: number[];
  hold: number[];
}

export interface HintResult {
  out: string;
  recipe: string[];
  kind: string;
  using?: string;
  cells?: number[];
  moveFrom?: number;
}

export type RunEvent =
  | { type: 'placed'; at: number; tile: string }
  | { type: 'nope'; at: number }
  | { type: 'combine'; cells: number[]; inputs: string[]; at: number; out: string; pts: number; mult: number; close: number }
  | { type: 'shipped'; at: number; out: string; bonus: number }
  | { type: 'chapter-up'; chapter: number; grants?: Partial<Record<'mv' | 'swap' | 'clear' | 'hint' | 'shore' | 'pluck' | 'pull', number>> }
  | { type: 'crumble'; cells: number[] }
  | { type: 'hold-crumble'; slots: number[]; tiles: string[] }
  | { type: 'discovery'; out: string; recipe: string[]; recipeId?: string }
  | { type: 'dealt' }
  | { type: 'wipe'; spent: number }
  | { type: 'core-complete'; turns: number }
  | { type: 'bonus-found'; out: string }
  | { type: 'mission-done'; mission: Mission; next: Mission | null; streak?: number; bonus?: number }
  | { type: 'reward'; reward: LevelReward }
  | { type: 'challenge'; mission: Mission }
  | { type: 'redraw'; old: Mission; next: Mission }
  | { type: 'mission-failed'; mission: Mission; next: Mission | null; lives: number }
  | { type: 'over' };

export type Action =
  | { type: 'place'; slot: number; cell: number; source: TileSource }
  | { type: 'drop-on'; slot: number; cell: number; source: TileSource }
  | { type: 'choose'; outputIndex: number }
  | { type: 'cancel-choice' }
  | { type: 'swap' }
  | { type: 'clear'; cell: number }
  | { type: 'hint' }
  | { type: 'move'; from: number; to: number }
  | { type: 'promote'; cell: number }
  | { type: 'shore'; cell: number }
  | { type: 'hold'; slot: number }
  | { type: 'pluck-hold'; cell: number }
  | { type: 'pull'; item: string }
  | { type: 'wipe-board' }
  | { type: 'pick-reward'; index: number }
  | { type: 'redraw-mission'; index: number }
  | { type: 'finish' }
  | { type: 'undo' };

export interface ViewDiff {
  set: Record<string, unknown>;
  unset: string[];
}

/** `/runs/start?view=thin` (T-0557): the run and its client view in one
 *  answer, so the board draws without a second request. */
export interface RunStartResponse {
  runId: string;
  eventCount: number;
  startedAt: string | null;
  resumed: boolean;
  state: CombineView;
  affordances: Affordances;
  items: Record<string, CatalogItem>;
  /** Endless score season (T-0459): the device best is keyed by it. */
  scoreSeason: number;
}

export interface MoveViewResponse extends PredictFields {
  seq: number;
  state: CombineView;
  affordances: Affordances;
  items: Record<string, CatalogItem>;
  startedAt: string | null;
  scoreSeason: number;
}

export interface MoveResponse extends PredictFields {
  seq: number;
  noop: boolean;
  replayed?: boolean;
  events: RunEvent[];
  diff: ViewDiff;
  affordances: Affordances;
  items: Record<string, CatalogItem>;
  hint?: HintResult;
  /** Per discovered item: first-ever in the run's scope, and its fact. */
  discoveries?: Record<string, { firstLifetime: boolean; fact: string | null }>;
}

/** Device prediction (T-0647): `?predict=1` on the view and `predict: true`
 *  on a move add these. Opaque here; predictor.ts reads them. */
export interface PredictFields {
  pstate?: unknown;
  kit?: unknown;
  scopeKnown?: string[];
  theme?: unknown;
  pdiff?: ViewDiff;
}

/* ---------- the guided tutorial (POST /api/combine/tutorial) ---------- */

export type TutorialSignal =
  | 'helpers-open'
  | 'move-mode'
  | 'shore-mode'
  | 'history-open'
  /** History opened in pick mode from the Pull helper (T-0596). */
  | 'pull-open'
  | 'recipe-chip'
  | 'more-open'
  | 'discovery-closed'
  | 'book-open'
  | 'card-open'
  /** The Look sheet opened / closed (T-0807). */
  | 'look-open'
  | 'look-closed';

export type TutorialZone =
  | 'tray'
  | 'board'
  | 'hold'
  /** The History button (T-0596). 'shelf' and 'pull' are an older server's names. */
  | 'history'
  | 'shelf'
  | 'score'
  | 'helpers'
  | 'recipes'
  | 'pull'
  | 'discovery'
  | 'more'
  | 'book'
  | 'chapter'
  /** The More sheet's Look row (T-0807). */
  | 'look';

export type TutorialEntry = { action: Action } | { signal: TutorialSignal; item?: string | null } | { next: true };

/** The coach card for the current step (the web's tutorial.ts step). */
export interface TutorialStep {
  lesson: number;
  title: string;
  lessons: string[];
  step: number;
  steps: number;
  tip: string;
  spot: TutorialZone | null;
  hl: { board: number[]; tray: number[]; hold: number[]; history: string[] };
  menu: string | null;
  next: string | null;
  signal: TutorialSignal | null;
  item: string | null;
  demo: boolean;
  back: number[];
}

export interface TutorialResponse extends MoveResponse {
  rejected: boolean;
  complete: boolean;
  state: CombineView;
  tutorial: TutorialStep;
  detail?: ItemDetail;
  book?: Book;
}

export interface FinishResponse {
  /** The final run's client view (over): read for totals only. */
  state: CombineView;
  eventCount: number;
  durationMs?: number | null;
  ended?: true;
  alreadyEnded?: true;
  /** T-0315: the stored state was already over and was banked from it. */
  rescued?: 'engine-version' | 'event-count';
}

/** The detail card for one item (GET /runs/[id]/item), by the web card's
 *  rules: only what the player has found is named. */
export interface ItemDetail {
  item: CatalogItem & { id: string; fact: string | null };
  known: boolean;
  recipes: { all: string[]; used: boolean; made: boolean; recipeId: string | null }[];
  lore: string[] | null;
  goesInto: string[];
  goesIntoMore: number;
  canExplore: boolean;
  /** The item page's code, once the card may link out. */
  code: string | null;
  pull: { left: number; blocked: string | null } | null;
  items: Record<string, CatalogItem>;
}

/** One link in the card's Evidence view (T-0762). Text that names
 *  something the player hasn't found comes as null. */
export interface CardLink {
  item: string;
  word: string;
  confidence: 'established' | 'strong' | 'debated' | 'hypothesis';
  note: string | null;
  evidence: {
    type: string;
    stance: string;
    summary: string | null;
    sources: { title: string; authors: string | null; year: number | null; url: string | null; kind: string }[];
  }[];
}

/** The card's Evidence view (GET /runs/[id]/evidence, T-0762): the
 *  recipes the card shows, link by link, and the item's own links. */
export interface CardEvidence {
  item: string;
  known: boolean;
  recipes: { recipeId: string; all: string[]; used: boolean; links: CardLink[] }[];
  links: CardLink[];
  withheld: number;
  items: Record<string, CatalogItem>;
}

/** The collection book for a run's theme (GET /runs/[id]/book). */
export interface Book {
  theme: { code: string; name: string };
  total: number;
  got: number;
  kinds: { kind: string; total: number; found: string[]; all: string[] }[];
  foundAt: Record<string, number>;
  thisRun: string[];
  madeCounts: Record<string, number>;
  discovered: { got: number; total: number; theme: string };
  mastery: Record<string, { made: number; available: number; mastered: boolean }>;
  items: Record<string, CatalogItem>;
  signedIn: boolean;
}

export interface Reaction {
  mine: -1 | 1 | null;
  up: number;
  down: number;
}

export interface DailyStatus {
  /** Null signed out: only the device knows a guest's finish. */
  finished: boolean | null;
  /** The daily's host theme. */
  theme: string;
  /** The daily intro's streak and results (T-0582); null signed out. Counts only. */
  record?: DailyIntroRecord | null;
}

export interface CombineTheme {
  code: string;
  label: string;
  description: string;
  memberCount: number;
}

export interface LeaderboardRow {
  handle: string | null;
  manifestFound: number;
  manifestSize: number;
  bonusFound: number;
  bonusSize: number;
  turns: number;
  durationMs: number | null;
  score: number;
}

/** A non-2xx answer. `status` 0 means the request never got an answer. */
export class CombineApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown> | null,
  ) {
    super(`HTTP ${status}${body && typeof body.error === 'string' ? `: ${body.error}` : ''}`);
  }
  /** Given up on after TIMEOUT_MS (T-0783): a slow server, not a bad signal. */
  timedOut = false;
}

/** How long a request may take before it counts as dropped. A phone on a
 *  bad connection can leave a fetch hanging for minutes; a move that never
 *  answers used to leave the board stuck "in flight" (T-0557). A timed-out
 *  move is retried with the same seq, which the server answers from its
 *  stored result if the first one did land. */
const TIMEOUT_MS = 8000;

/** Dev-only trace of move sequencing, queued drops and finish (T-0557). */
export function clog(...args: unknown[]) {
  if (__DEV__) console.log('[combine]', ...args);
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  const t0 = Date.now();
  try {
    res = await apiFetch(`${apiBase()}${path}`, {
      method,
      headers: body === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: abort.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    clog(method, path, 'no answer after', Date.now() - t0, 'ms:', abort.signal.aborted ? 'timeout' : String(e));
    const err = new CombineApiError(0, null);
    err.timedOut = abort.signal.aborted;
    throw err;
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  clearTimeout(timer);
  if (!res.ok) {
    clog(method, path, res.status, json?.error ?? '', `${Date.now() - t0}ms`);
    // The server no longer knows this device (T-0715): offer sign-in, as
    // lib/api.ts does for the other screens.
    if (res.status === 401 && json?.error === 'sign_in_required') signInRequired();
    throw new CombineApiError(res.status, json);
  }
  return json as T;
}

const run = (id: string, what: string) => `/api/combine/runs/${encodeURIComponent(id)}/${what}`;

export const combineRunApi = {
  /** Start, or resume the slot's active run, with its client view. */
  start: (mode: RunMode, theme: string, dailyKey: string | null, restart = false, startLevel = 1) =>
    call<RunStartResponse>('POST', '/api/combine/runs/start?view=thin', {
      mode,
      theme,
      ...(mode === 'daily' && dailyKey ? { dailyKey } : {}),
      ...(restart ? { restart: true } : {}),
      // A head start (T-0723); the server checks the player reached it.
      ...(startLevel > 1 ? { startLevel } : {}),
    }),
  /** The run's view; `predict` adds what the app predicts moves from (T-0647). */
  view: (runId: string, predict = false) => call<MoveViewResponse>('GET', `${run(runId, 'move')}${predict ? '?predict=1' : ''}`),
  move: (runId: string, seq: number, action: Action, predict = false) =>
    call<MoveResponse>('POST', run(runId, 'move'), { seq, action, ...(predict ? { predict: true } : {}) }),
  /** Bank the run. `actions` is `[{type:'finish'}]` to end it early. */
  finish: (runId: string, baseEventCount: number, actions: Action[]) =>
    call<FinishResponse>('POST', `${run(runId, 'finish')}?view=thin`, { baseEventCount, actions }),
  /** Bank a run left on an older engine from its last stored state (T-0313). */
  finalizeLegacy: (runId: string) =>
    call<{ finalized?: true; alreadyEnded?: true }>('POST', run(runId, 'finalize-legacy'), {}),
  item: (runId: string, item: string) => call<ItemDetail>('GET', `${run(runId, 'item')}?item=${encodeURIComponent(item)}`),
  book: (runId: string) => call<Book>('GET', run(runId, 'book')),
  evidence: (runId: string, item: string) => call<CardEvidence>('GET', `${run(runId, 'evidence')}?item=${encodeURIComponent(item)}`),
  /** Signed-in endless bests per theme, this score season (null signed out). */
  serverBests: () =>
    call<{ combine?: { bestByTheme?: Record<string, { bestScore: number }>; levelByTheme?: Record<string, number> } }>('GET', '/api/account/stats').then(
      (r) => ({ bests: r.combine?.bestByTheme ?? {}, levels: r.combine?.levelByTheme ?? {} }),
      () => null,
    ),
  /** Starts the daily's server clock (idempotent). */
  startDaily: (runId: string) => call<{ runId: string; startedAt: string | null }>('POST', run(runId, 'start-daily')),
  themes: () => call<{ themes: CombineTheme[] }>('GET', '/api/combine/themes').then((r) => r.themes),
  /** Whether today's daily is finished (null signed out) and its host theme. */
  dailyStatus: (day: string) => call<DailyStatus>('GET', `/api/combine/daily/status?day=${encodeURIComponent(day)}`),
  /** Up/down counts and the caller's own vote for one recipe or item. */
  reaction: (target: 'recipe' | 'item', id: string) =>
    call<{ recipe: Record<string, Reaction>; item: Record<string, Reaction> }>('GET', `/api/combine/reactions?${target}=${encodeURIComponent(id)}`).then(
      (r) => r[target][id] ?? { mine: null, up: 0, down: 0 },
    ),
  /** Signed in only; 0 clears the vote. */
  react: (target: 'recipe' | 'item', id: string, value: -1 | 0 | 1) =>
    call<{ ok: true }>('POST', '/api/combine/reactions', { targetKind: target, targetId: id, value }),
  leaderboard: (day: string, theme: string) =>
    call<{ rows: LeaderboardRow[] }>(
      'GET',
      `/api/combine/daily/leaderboard?day=${encodeURIComponent(day)}&theme=${encodeURIComponent(theme)}`,
    ).then((r) => r.rows),
  /** One replay of a tutorial lesson: the board, the step, and whether the last entry was off the rails. */
  tutorial: (lesson: number, log: TutorialEntry[], extra?: { item?: string; book?: boolean }) =>
    call<TutorialResponse>('POST', '/api/combine/tutorial', { lesson, log, ...extra }),
  /** Signed in: whether the account has seen (or waved off) the tutorial. Null signed out. */
  tutorialSeen: () => call<{ seen: boolean }>('GET', '/api/combine/tutorial-seen').then((r) => r.seen, () => null),
  markTutorialSeen: () => call<{ ok: true }>('POST', '/api/combine/tutorial-seen', {}).catch(() => null),
  /** Whether someone is signed in, and their public handle (null for none). */
  session: () =>
    call<{ user?: { id?: string; handle?: string | null } } | null>('GET', '/api/auth/get-session').then(
      (r) => ({ signedIn: !!r?.user?.id, handle: r?.user?.handle ?? null }),
      () => ({ signedIn: false, handle: null }),
    ),
};
