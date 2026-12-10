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
import type { Tier } from '@/constants/theme';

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
}

export interface ChoiceOption {
  out: string;
  all: string[];
}

export interface Choosing {
  options: ChoiceOption[];
  cells: number[];
  cancellable?: boolean;
  kind?: 'outputs' | 'ingredients';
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
  mode: RunMode | 'fast';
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
  levelProgress: number;
  lives: number | null;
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
  | { type: 'chapter-up'; chapter: number }
  | { type: 'crumble'; cells: number[] }
  | { type: 'hold-crumble'; slots: number[]; tiles: string[] }
  | { type: 'discovery'; out: string }
  | { type: 'dealt' }
  | { type: 'wipe' }
  | { type: 'core-complete'; turns: number }
  | { type: 'bonus-found'; out: string }
  | { type: 'mission-done'; mission: Mission; next: Mission | null }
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
  | { type: 'finish' }
  | { type: 'undo' };

export interface ViewDiff {
  set: Record<string, unknown>;
  unset: string[];
}

export interface RunStartResponse {
  runId: string;
  eventCount: number;
  startedAt: string | null;
  resumed: boolean;
}

export interface MoveViewResponse {
  seq: number;
  state: CombineView;
  affordances: Affordances;
  items: Record<string, CatalogItem>;
  startedAt: string | null;
}

export interface MoveResponse {
  seq: number;
  noop: boolean;
  replayed?: boolean;
  events: RunEvent[];
  diff: ViewDiff;
  affordances: Affordances;
  items: Record<string, CatalogItem>;
  hint?: HintResult;
}

export interface FinishResponse {
  /** The final run state (over): read for totals only. */
  state: CombineView;
  eventCount: number;
  durationMs?: number | null;
  ended?: true;
  alreadyEnded?: true;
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
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch(`${apiBase()}${path}`, {
      method,
      headers: body === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new CombineApiError(0, null);
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) throw new CombineApiError(res.status, json);
  return json as T;
}

const run = (id: string, what: string) => `/api/combine/runs/${encodeURIComponent(id)}/${what}`;

export const combineRunApi = {
  /** Start, or resume the slot's active run. The response's state (which
   *  still carries rng and seed) is ignored: the board loads `view`. */
  start: (mode: RunMode, theme: string, dailyKey: string | null, restart = false) =>
    call<RunStartResponse>('POST', '/api/combine/runs/start', {
      mode,
      theme,
      ...(mode === 'daily' && dailyKey ? { dailyKey } : {}),
      ...(restart ? { restart: true } : {}),
    }),
  view: (runId: string) => call<MoveViewResponse>('GET', run(runId, 'move')),
  move: (runId: string, seq: number, action: Action) => call<MoveResponse>('POST', run(runId, 'move'), { seq, action }),
  /** Bank the run. `actions` is `[{type:'finish'}]` to end it early. */
  finish: (runId: string, baseEventCount: number, actions: Action[]) =>
    call<FinishResponse>('POST', run(runId, 'finish'), { baseEventCount, actions }),
  /** Starts the daily's server clock (idempotent). */
  startDaily: (runId: string) => call<{ runId: string; startedAt: string | null }>('POST', run(runId, 'start-daily')),
  themes: () => call<{ themes: CombineTheme[] }>('GET', '/api/combine/themes').then((r) => r.themes),
  /** Null signed out: only the device knows a guest's finish. */
  dailyStatus: (day: string) =>
    call<{ finished: boolean | null }>('GET', `/api/combine/daily/status?day=${encodeURIComponent(day)}`).then((r) => r.finished),
  leaderboard: (day: string) =>
    call<{ rows: LeaderboardRow[] }>('GET', `/api/combine/daily/leaderboard?day=${encodeURIComponent(day)}&theme=everything`).then(
      (r) => r.rows,
    ),
  /** The signed-in player's public handle, or null for a guest. */
  handle: () =>
    call<{ user?: { handle?: string | null } } | null>('GET', '/api/auth/get-session').then(
      (r) => r?.user?.handle ?? null,
      () => null,
    ),
};
