/**
 * Forge (T-0818; Recipe match until T-0832): a match-3 style puzzle on the knowledge base. A
 * playtest prototype, app only, no server.
 *
 * - The board is a square grid of item tiles drawn from the level's base items.
 * - A recipe has 2 to 4 ingredients (T-0825). A swap of two neighbours is
 *   legal only when it lines up all of one recipe's ingredients, in any
 *   order, in a straight run of a row or a column.
 * - A matched run clears and leaves the recipe's result in one of its
 *   cells: the swapped cell when the run used one, otherwise its middle
 *   (the later of the two middles; for a pair, the later cell in reading
 *   order). Longer recipes are matched before shorter ones.
 * - A result that is no ingredient of the level's recipes is collected: it
 *   pops. Results that are ingredients stay to be combined again, so chains
 *   climb (rock + water → clay, clay + kiln → brick).
 * - Tiles fall, new base tiles drop in, and new runs resolve in rounds.
 * - Goals are "make N of X" within a move budget. A board with no legal
 *   swap is reshuffled.
 *
 * Pure and seeded: same state and swap, same result.
 */

export type MatchTier = 'F' | 'N' | 'M' | 'C' | 'P' | 'S';

export interface MatchItem {
  name: string;
  tier: MatchTier;
  kind: string;
  symbol?: string | null;
}

export interface MatchRecipe {
  /** 2 to 4 ingredients, each once. */
  parts: string[];
  makes: string;
}

export interface MatchGoal {
  item: string;
  count: number;
}

export interface MatchLevel {
  id: string;
  title: string;
  /** Items that drop onto the board. */
  base: string[];
  /** Two-ingredient recipes; a pair makes at most one thing. */
  recipes: MatchRecipe[];
  goals: MatchGoal[];
  moves: number;
  /** This level's REFILL_PAIR_CHANCE, when it needs its own. */
  refill?: number;
}

export interface Tile {
  /** Stable for the tile's life, so the board can animate it. */
  id: number;
  item: string;
}

export type Cell = readonly [row: number, col: number];
export type Grid = Tile[][];

export interface MatchState {
  size: number;
  board: Grid;
  movesLeft: number;
  /** How many of each item were made this level. */
  made: Record<string, number>;
  nextId: number;
  seed: number;
  status: 'playing' | 'won' | 'lost';
  /**
   * Moves earned back by long chains (T-0822): a swap whose cascade runs
   * bonusRounds(level) combine rounds or more earns one. They count toward
   * stars only, never as moves to play, and at most starNeeds(level, 2).
   */
  chainBonus?: number;
}

/** One frame of a move, for the board to animate through. */
export interface MatchStep {
  kind: 'swap' | 'combine' | 'settle' | 'shuffle';
  /** Null where a tile just cleared. */
  board: (Tile | null)[][];
  /** What was made in this frame, and where. */
  made?: { item: string; at: Cell; collected: boolean }[];
  /** For a combine: its round in the move's chain, from 1. */
  round?: number;
}

export const MATCH_SIZE = 7;
const MAX_ROUNDS = 30;

// ---------------------------------------------------------------- rng

/** mulberry32: returns [value in [0, 1), next seed]. */
function rand(seed: number): [number, number] {
  const next = (seed + 0x6d2b79f5) | 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, next];
}

class Rng {
  constructor(public seed: number) {}
  int(n: number): number {
    const [v, s] = rand(this.seed);
    this.seed = s;
    return Math.floor(v * n);
  }
}

// ---------------------------------------------------------------- recipes

/** A set of ingredients, in any order. */
const partsKey = (items: string[]) => items.slice().sort().join('\u0000');

/** The level's recipes, by ingredient set. */
export function recipeIndex(level: MatchLevel): Map<string, string> {
  const m = new Map<string, string>();
  for (const r of level.recipes) m.set(partsKey(r.parts), r.makes);
  return m;
}

/** The recipe sizes in an index, longest first. */
const sizesCache = new WeakMap<Map<string, string>, number[]>();
function sizesOf(index: Map<string, string>): number[] {
  let sizes = sizesCache.get(index);
  if (!sizes) {
    sizes = [...new Set([...index.keys()].map((k) => k.split('\u0000').length))].sort((x, y) => y - x);
    sizesCache.set(index, sizes);
  }
  return sizes;
}

function ingredients(level: MatchLevel): Set<string> {
  return new Set(level.recipes.flatMap((r) => r.parts));
}

/** What a set of items makes in this level, or null. */
export function makes(index: Map<string, string>, ...items: string[]): string | null {
  return index.get(partsKey(items)) ?? null;
}

// ---------------------------------------------------------------- board

const clone = (g: Grid): Grid => g.map((row) => row.slice());
const inside = (size: number, [r, c]: Cell) => r >= 0 && c >= 0 && r < size && c < size;
export const adjacent = (a: Cell, b: Cell) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1;
/** Along a row, then down a column. */
const AXES: Cell[] = [
  [0, 1],
  [1, 0],
];
const runCells = ([r, c]: Cell, [dr, dc]: Cell, k: number): Cell[] => Array.from({ length: k }, (_, i) => [r + dr * i, c + dc * i] as const);

/**
 * Whether `item` at `at` would complete a recipe run with the tiles already
 * there. `back` checks only runs that end at `at` (a board filled in reading
 * order); otherwise every run through it.
 */
function completes(
  board: (Tile | null | undefined)[][],
  size: number,
  index: Map<string, string>,
  at: Cell,
  item: string,
  back: boolean,
): boolean {
  for (const k of sizesOf(index)) {
    for (const axis of AXES) {
      for (let off = k - 1; off >= (back ? k - 1 : 0); off--) {
        const start: Cell = [at[0] - axis[0] * off, at[1] - axis[1] * off];
        const cells = runCells(start, axis, k);
        if (!cells.every((x) => inside(size, x))) continue;
        const items: string[] = [];
        for (const [r, c] of cells) {
          const t = r === at[0] && c === at[1] ? item : board[r]?.[c]?.item;
          if (t == null) break;
          items.push(t);
        }
        if (items.length === k && index.has(partsKey(items))) return true;
      }
    }
  }
  return false;
}

/** A fresh board with no ready-made runs and at least one legal swap. */
function deal(level: MatchLevel, size: number, rng: Rng, nextId: number): { board: Grid; nextId: number } {
  const index = recipeIndex(level);
  for (let attempt = 0; ; attempt++) {
    const board: Grid = [];
    let id = nextId;
    for (let r = 0; r < size; r++) {
      const row: Tile[] = [];
      for (let c = 0; c < size; c++) {
        const fits = (item: string) => !completes([...board, row], size, index, [r, c], item, true);
        // Uniform, and only on a clash pick among the items that fit.
        let item = level.base[rng.int(level.base.length)];
        if (!fits(item)) {
          const ok = level.base.filter(fits);
          if (ok.length) item = ok[rng.int(ok.length)];
        }
        row.push({ id: id++, item });
      }
      board.push(row);
    }
    // After many tries take what there is: a board with pairs resolves itself.
    if ((findGroups(board, index, []).length === 0 && hasMove(board, index)) || attempt > 50) return { board, nextId: id };
  }
}

export function newGame(level: MatchLevel, seed: number, size = MATCH_SIZE): MatchState {
  const rng = new Rng(seed);
  const { board, nextId } = deal(level, size, rng, 1);
  return { size, board, movesLeft: level.moves, made: {}, nextId, seed: rng.seed, status: 'playing' };
}

/** A recipe's ingredients in a run, and the cell its result lands on. */
export interface Group {
  cells: Cell[];
  keep: Cell;
  makes: string;
}

/**
 * Non-overlapping recipe runs on the board, longest recipes first. Within a
 * length, runs through a `first` cell are taken first (the result lands on
 * that cell), then the rest in reading order (the result lands on the
 * run's later middle). For pairs this is T-0818's order exactly.
 */
export function findGroups(board: Grid, index: Map<string, string>, first: Cell[]): Group[] {
  const size = board.length;
  const used = new Set<string>();
  const key = ([r, c]: Cell) => `${r},${c}`;
  const groups: Group[] = [];
  const take = (cells: Cell[], keep: Cell) => {
    if (!cells.every((x) => inside(size, x)) || cells.some((x) => used.has(key(x)))) return;
    const m = index.get(partsKey(cells.map(([r, c]) => board[r][c].item)));
    if (!m) return;
    for (const x of cells) used.add(key(x));
    groups.push({ cells, keep, makes: m });
  };
  for (const k of sizesOf(index)) {
    for (const cell of first) {
      for (let off = k - 1; off >= 0; off--) {
        for (const axis of AXES) take(runCells([cell[0] - axis[0] * off, cell[1] - axis[1] * off], axis, k), cell);
      }
    }
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        for (const axis of AXES) {
          const cells = runCells([r, c], axis, k);
          take(cells, cells[Math.floor(k / 2)]);
        }
      }
    }
  }
  return groups;
}

function swapped(board: Grid, a: Cell, b: Cell): Grid {
  const g = clone(board);
  const t = g[a[0]][a[1]];
  g[a[0]][a[1]] = g[b[0]][b[1]];
  g[b[0]][b[1]] = t;
  return g;
}

/**
 * Whether swapping a and b would line up a recipe through either of them.
 * Only runs through a or b are checked: on a settled board every new run
 * passes through a moved tile (T-0827: a whole-board scan per swap took
 * up to a second a move on the phone).
 */
export function isLegal(board: Grid, index: Map<string, string>, a: Cell, b: Cell): boolean {
  const size = board.length;
  if (!adjacent(a, b) || !inside(size, a) || !inside(size, b)) return false;
  const g = swapped(board, a, b);
  return completes(g, size, index, a, g[a[0]][a[1]].item, false) || completes(g, size, index, b, g[b[0]][b[1]].item, false);
}

/** Every legal swap, each once (right and down from each cell). */
export function legalMoves(board: Grid, index: Map<string, string>): [Cell, Cell][] {
  const size = board.length;
  const out: [Cell, Cell][] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (c + 1 < size && isLegal(board, index, [r, c], [r, c + 1])) out.push([[r, c], [r, c + 1]]);
      if (r + 1 < size && isLegal(board, index, [r, c], [r + 1, c])) out.push([[r, c], [r + 1, c]]);
    }
  }
  return out;
}

/** Whether any swap is legal (stops at the first). */
export function hasMove(board: Grid, index: Map<string, string>): boolean {
  const size = board.length;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (c + 1 < size && isLegal(board, index, [r, c], [r, c + 1])) return true;
      if (r + 1 < size && isLegal(board, index, [r, c], [r + 1, c])) return true;
    }
  }
  return false;
}

/**
 * A refill that would leave a dead board (no pending run, no legal swap)
 * changes one of its new tiles to an item that opens a swap (T-0827): a
 * reshuffle read as a bug. Quietly where it can; otherwise, when `loud`,
 * by completing a run, which the caller allows once a swap: every round
 * looped a cascade to MAX_ROUNDS (T-0833: one swap made 30 bottles), and
 * never left boards that only a reshuffle could fix (T-0834). Returns
 * whether it completed a run. No random draws.
 */
function revive(out: (Tile | null)[][], gaps: Cell[], level: MatchLevel, index: Map<string, string>, loud: boolean): boolean {
  const g = out as Grid;
  if (!gaps.length || findGroups(g, index, []).length > 0 || hasMove(g, index)) return false;
  const size = out.length;
  // Quiet choices for one new tile: other base items that complete no run there.
  const quiet = ([r, c]: Cell) => level.base.filter((item) => item !== out[r][c]!.item && !completes(out, size, index, [r, c], item, false));
  for (const [r, c] of gaps) {
    const was = out[r][c]!;
    for (const item of quiet([r, c])) {
      out[r][c] = { id: was.id, item };
      if (hasMove(g, index)) return false;
    }
    out[r][c] = was;
  }
  if (!loud) return false;
  // Last resort, once a swap: a change that completes a run, a free combine
  // rather than a reshuffle. More than once looped a cascade to MAX_ROUNDS
  // (the run clears, the gap refills dead, revive completes another).
  for (const [r, c] of gaps) {
    const was = out[r][c]!;
    for (const item of level.base) {
      if (item === was.item) continue;
      out[r][c] = { id: was.id, item };
      if (hasMove(g, index) || findGroups(g, index, []).length > 0) return true;
    }
    out[r][c] = was;
  }
  return false;
}

/**
 * How often a new tile may land next to a partner anyway. At 1 (pure
 * chance) one swap could clear a whole level (T-0820); at 0.2 the board
 * went flat, with almost no cascades (T-0821 playtest). Goals are sized so
 * cascades help without finishing a level (T-0822).
 */
export const REFILL_PAIR_CHANCE = 0.7;
/**
 * Each later round of one swap's cascade keeps this share of the round
 * before's pair chance, so chains run a few rounds and then die out. With
 * the board kept mixed (T-0833) an undamped cascade fed itself and one swap
 * could clear the level.
 */
export const CASCADE_FADE = 0.5;
/** Revives that may complete a run, a swap (see revive). */
export const LOUD_REVIVES = 3;
/** From this round of a cascade on, results are collected even when they are ingredients. */
export const CASCADE_REST = 10;
/**
 * How many combine rounds one swap needs at least to climb the level's
 * longest recipe chain (rock + wood → mill, mill + wheat → flour, egg +
 * flour → pasta: 3). Base items are depth 0, so a recipe that remakes one
 * (Workshop's saw + tree → wood) adds no depth.
 */
export function chainDepth(level: MatchLevel): number {
  const base = new Set(level.base);
  const memo = new Map<string, number>();
  const depth = (item: string, seen: Set<string>): number => {
    if (base.has(item) || seen.has(item)) return 0;
    const known = memo.get(item);
    if (known != null) return known;
    const next = new Set(seen).add(item);
    const d = Math.max(0, ...level.recipes.filter((r) => r.makes === item).map((r) => 1 + Math.max(...r.parts.map((x) => depth(x, next)))));
    memo.set(item, d);
    return d;
  };
  return Math.max(0, ...level.recipes.map((r) => depth(r.makes, new Set())));
}

/**
 * Rounds a swap's cascade must run to earn a chain bonus: two past the
 * level's own recipe chain, so making the goal the usual way never counts
 * (T-0822 playtest: at a flat 3, Pasta paid one on most moves).
 */
export const bonusRounds = (level: MatchLevel) => chainDepth(level) + 2;

/**
 * The share of the board a level's fillers (base items in no recipe) hold
 * between them; the ingredients split the rest evenly. Fillers keep falling
 * tiles from meeting partners: with less, one swap's cascade could run
 * through the whole goal.
 */
export const FILLER_SHARE = 0.3;

const targetCache = new WeakMap<MatchLevel, Map<string, number>>();

/** How many tiles of each base item the refill aims for on a board of `cells`. */
function targets(level: MatchLevel, cells: number): Map<string, number> {
  const known = targetCache.get(level);
  if (known) return known;
  const used = new Set(level.recipes.flatMap((r) => r.parts));
  const fillers = level.base.filter((b) => !used.has(b));
  const parts = level.base.filter((b) => used.has(b));
  const fillerCells = fillers.length && parts.length ? cells * FILLER_SHARE : fillers.length ? cells : 0;
  const out = new Map<string, number>();
  for (const f of fillers) out.set(f, Math.ceil(fillerCells / fillers.length));
  for (const p of parts) out.set(p, Math.ceil((cells - fillerCells) / parts.length));
  targetCache.set(level, out);
  return out;
}

/**
 * Draw a new base tile, favouring what the board is short of. An even draw
 * let the tiles that never combine (fillers, spare partners) pile up, since
 * ingredients leave the board and they don't: by move 20 one item held most
 * of the board (T-0833 playtest). Each item's weight is how far it sits
 * below its target, so one at or over it isn't drawn at all (a gentler
 * floor still let the filler creep up: ingredients that drop in often
 * combine in the same cascade, the filler never does). If every item is at
 * its target, the draw is even.
 */
function drawBase(items: readonly string[], counts: Map<string, number>, target: Map<string, number>, rng: Rng): string {
  const weights = items.map((item) => Math.max(0, target.get(item)! - (counts.get(item) ?? 0)));
  const total = weights.reduce((a, b) => a + b, 0);
  if (total === 0) return items[rng.int(items.length)];
  let roll = rng.int(total);
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll < 0) return items[i];
  }
  return items[items.length - 1];
}

/** Tiles fall to fill gaps; new base tiles drop in from the top, mostly not beside a partner. */
function settle(
  board: (Tile | null)[][],
  level: MatchLevel,
  rng: Rng,
  nextId: number,
  round: number,
  loud: number,
): { board: Grid; nextId: number; loud: number } {
  const size = board.length;
  const index = recipeIndex(level);
  const out: (Tile | null)[][] = Array.from({ length: size }, () => new Array<Tile | null>(size).fill(null));
  for (let c = 0; c < size; c++) {
    let write = size - 1;
    for (let r = size - 1; r >= 0; r--) {
      const t = board[r][c];
      if (t) out[write--][c] = t;
    }
  }
  const gaps: Cell[] = [];
  let id = nextId;
  const counts = new Map<string, number>();
  for (const row of out) for (const t of row) if (t) counts.set(t.item, (counts.get(t.item) ?? 0) + 1);
  const target = targets(level, size * size);
  const pairChance = Math.round((level.refill ?? REFILL_PAIR_CHANCE) * CASCADE_FADE ** (round - 1) * 1000);
  // Fill from the bottom of each gap up, so each new tile sees the tiles it lands on.
  for (let r = size - 1; r >= 0; r--) {
    for (let c = 0; c < size; c++) {
      if (out[r][c]) continue;
      gaps.push([r, c]);
      const fits = (item: string) => !completes(out, size, index, [r, c], item, false);
      let item = drawBase(level.base, counts, target, rng);
      if (!fits(item) && rng.int(1000) >= pairChance) {
        const ok = level.base.filter(fits);
        if (ok.length) item = drawBase(ok, counts, target, rng);
      }
      out[r][c] = { id: id++, item };
      counts.set(item, (counts.get(item) ?? 0) + 1);
    }
  }
  const used = revive(out, gaps, level, index, loud > 0);
  return { board: out as Grid, nextId: id, loud: used ? loud - 1 : loud };
}

function shuffle(board: Grid, index: Map<string, string>, level: MatchLevel, rng: Rng, nextId: number): { board: Grid; nextId: number } {
  const size = board.length;
  for (let attempt = 0; attempt < 50; attempt++) {
    const tiles = board.flat();
    for (let i = tiles.length - 1; i > 0; i--) {
      const j = rng.int(i + 1);
      [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
    }
    const g: Grid = Array.from({ length: size }, (_, r) => tiles.slice(r * size, r * size + size));
    if (findGroups(g, index, []).length === 0 && hasMove(g, index)) return { board: g, nextId };
  }
  // The tiles on the board can't make a playable layout: deal fresh ones.
  return deal(level, size, rng, nextId);
}

const goalsMet = (level: MatchLevel, made: Record<string, number>) =>
  level.goals.every((g) => (made[g.item] ?? 0) >= g.count);

/**
 * Play a swap. Returns null when it isn't legal (or the game is over);
 * otherwise the new state and the frames to animate.
 */
export function play(level: MatchLevel, state: MatchState, a: Cell, b: Cell): { state: MatchState; steps: MatchStep[] } | null {
  if (state.status !== 'playing') return null;
  const index = recipeIndex(level);
  if (!isLegal(state.board, index, a, b)) return null;
  const rng = new Rng(state.seed);
  const keepers = ingredients(level);
  const size = state.board.length;
  const made = { ...state.made };
  let nextId = state.nextId;
  let board = swapped(state.board, a, b);
  const steps: MatchStep[] = [{ kind: 'swap', board }];
  let first: Cell[] = [b, a];
  let rounds = 0;
  // Loud revives left this swap (see revive).
  let loud = LOUD_REVIVES;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const groups = findGroups(board, index, first);
    first = [];
    if (groups.length === 0) break;
    const next: (Tile | null)[][] = clone(board);
    const frame: NonNullable<MatchStep['made']> = [];
    for (const p of groups) for (const [r, c] of p.cells) next[r][c] = null;
    for (const p of groups) {
      // In a cascade (not the swap's own run) a result that would pair
      // straight away lands on another cell of its run if one is quiet:
      // results landing beside their next partner kept a mixed board
      // chaining for twenty-odd rounds (T-0833).
      const keep = round === 0 ? p.keep : ([p.keep, ...p.cells].find((x) => !completes(next, size, index, x, p.makes, false)) ?? p.keep);
      next[keep[0]][keep[1]] = { id: nextId++, item: p.makes };
      made[p.makes] = (made[p.makes] ?? 0) + 1;
      // Late in a long cascade every result pops: an ingredient left on the
      // board could pair again (Workshop's saw and wood made each other for
      // thirty rounds).
      frame.push({ item: p.makes, at: keep, collected: !keepers.has(p.makes) || round + 1 >= CASCADE_REST });
    }
    // The frame shows each result where it was made; collected ones then pop.
    rounds = round + 1;
    steps.push({ kind: 'combine', board: clone(next as Grid), made: frame, round: rounds });
    for (const f of frame) if (f.collected) next[f.at[0]][f.at[1]] = null;
    const settled = settle(next, level, rng, nextId, rounds, loud);
    loud = settled.loud;
    board = settled.board;
    nextId = settled.nextId;
    steps.push({ kind: 'settle', board });
  }

  const movesLeft = state.movesLeft - 1;
  const chainBonus = (state.chainBonus ?? 0) + (rounds >= bonusRounds(level) ? 1 : 0);
  const status = goalsMet(level, made) ? 'won' : movesLeft <= 0 ? 'lost' : 'playing';
  if (status === 'playing' && !hasMove(board, index)) {
    const s = shuffle(board, index, level, rng, nextId);
    board = s.board;
    nextId = s.nextId;
    steps.push({ kind: 'shuffle', board });
  }
  return { state: { ...state, board, movesLeft, made, nextId, seed: rng.seed, status, chainBonus }, steps };
}

/** Progress towards each goal, capped at its count. */
export function goalProgress(level: MatchLevel, state: MatchState): { item: string; count: number; have: number }[] {
  return level.goals.map((g) => ({ ...g, have: Math.min(g.count, state.made[g.item] ?? 0) }));
}

/** A legal swap to suggest after a pause, preferring one that makes a goal item. */
export function hint(level: MatchLevel, state: MatchState): [Cell, Cell] | null {
  const index = recipeIndex(level);
  const moves = legalMoves(state.board, index);
  const goals = new Set(level.goals.map((g) => g.item));
  for (const [a, b] of moves) {
    const groups = findGroups(swapped(state.board, a, b), index, [b, a]);
    if (groups.some((p) => goals.has(p.makes))) return [a, b];
  }
  return moves[0] ?? null;
}

/**
 * Moves to spare at the end, chain bonuses included (T-0822), at most the
 * budget. Bonuses count up to a 2-star margin, so chains lift a win by one
 * star at most and never earn three alone.
 */
export function spareMoves(level: MatchLevel, state: MatchState): number {
  return Math.min(level.moves, state.movesLeft + chainMoves(level, state));
}

/** The chain bonuses that count toward stars. */
export const chainMoves = (level: MatchLevel, state: MatchState) => Math.min(state.chainBonus ?? 0, starNeeds(level, 2));

/** Spare moves a star needs: 15% of the budget for 2, 30% for 3. */
export const starNeeds = (level: MatchLevel, stars: 2 | 3) => Math.ceil((level.moves * (stars === 3 ? 30 : 15)) / 100);

/**
 * Stars for a finished level (T-0821): none unless won, then 1, 2 with at
 * least 15% of the move budget to spare, 3 with at least 30%.
 */
export function starsFor(level: MatchLevel, state: MatchState): 0 | 1 | 2 | 3 {
  if (state.status !== 'won') return 0;
  const spare = spareMoves(level, state);
  return spare >= starNeeds(level, 3) ? 3 : spare >= starNeeds(level, 2) ? 2 : 1;
}

/** Saved best stars, one digit per level ("3201"), read and raised. */
export function readStars(saved: string, index: number): number {
  const d = Number(saved[index]);
  return d >= 0 && d <= 3 ? d : 0;
}

export function raiseStars(saved: string, index: number, stars: number): string {
  const digits = Array.from({ length: Math.max(saved.length, index + 1) }, (_, i) => String(readStars(saved, i)));
  digits[index] = String(Math.max(readStars(saved, index), stars));
  return digits.join('');
}
