import { describe, expect, it } from 'vitest';

import {
  adjacent,
  bonusRounds,
  chainDepth,
  findGroups,
  goalProgress,
  hasMove,
  hint,
  isLegal,
  legalMoves,
  makes,
  MATCH_SIZE,
  newGame,
  play,
  raiseStars,
  readStars,
  recipeIndex,
  spareMoves,
  starNeeds,
  starsFor,
  type Grid,
  type MatchLevel,
  type MatchState,
} from './engine';
import { MATCH_ITEMS, MATCH_LEVELS } from './levels';

const POTTERY: MatchLevel = {
  id: 't',
  title: 'Test',
  base: ['rock', 'water', 'kiln', 'salt'],
  recipes: [
    { parts: ['rock', 'water'], makes: 'clay' },
    { parts: ['clay', 'kiln'], makes: 'brick' },
  ],
  goals: [{ item: 'brick', count: 1 }],
  moves: 5,
};

let id = 1000;
const grid = (rows: string[][]): Grid => rows.map((r) => r.map((item) => ({ id: id++, item })));
const items = (g: (({ item: string } | null)[])[]) => g.map((r) => r.map((t) => t?.item ?? '.'));
const state = (board: Grid, over: Partial<MatchState> = {}): MatchState => ({
  size: board.length,
  board,
  movesLeft: 5,
  made: {},
  nextId: 1,
  seed: 7,
  status: 'playing',
  ...over,
});

describe('recipes', () => {
  it('match a pair in either order', () => {
    const index = recipeIndex(POTTERY);
    expect(makes(index, 'water', 'rock')).toBe('clay');
    expect(makes(index, 'rock', 'water')).toBe('clay');
    expect(makes(index, 'rock', 'kiln')).toBeNull();
  });

  it('adjacent means one step in a row or column', () => {
    expect(adjacent([0, 0], [0, 1])).toBe(true);
    expect(adjacent([0, 0], [1, 1])).toBe(false);
    expect(adjacent([2, 2], [2, 2])).toBe(false);
  });
});

describe('a new game', () => {
  it('is deterministic, has no pairs and has a move', () => {
    for (const level of MATCH_LEVELS) {
      const a = newGame(level, 42);
      expect(items(a.board)).toEqual(items(newGame(level, 42).board));
      const index = recipeIndex(level);
      expect(findGroups(a.board, index, [])).toEqual([]);
      expect(hasMove(a.board, index)).toBe(true);
      expect(a.board.flat().every((t) => level.base.includes(t.item))).toBe(true);
    }
  });
});

describe('a swap', () => {
  const board = grid([
    ['rock', 'salt', 'water'],
    ['salt', 'kiln', 'salt'],
    ['kiln', 'salt', 'kiln'],
  ]);
  const index = recipeIndex(POTTERY);

  it('is legal only when it puts a recipe side by side', () => {
    expect(isLegal(board, index, [0, 1], [0, 2])).toBe(true); // water next to rock
    expect(isLegal(board, index, [1, 0], [2, 0])).toBe(false);
    expect(isLegal(board, index, [0, 0], [1, 1])).toBe(false); // diagonal
    expect(legalMoves(board, index).length).toBeGreaterThan(0);
    expect(play(POTTERY, state(board), [1, 0], [2, 0])).toBeNull();
  });

  it('leaves the result where the moved tile landed, then settles', () => {
    const out = play(POTTERY, state(board), [0, 2], [0, 1])!;
    expect(out).not.toBeNull();
    const [swap, combine] = out.steps;
    expect(items(swap.board)[0]).toEqual(['rock', 'water', 'salt']);
    expect(combine.kind).toBe('combine');
    expect(combine.made).toEqual([{ item: 'clay', at: [0, 1], collected: false }]);
    expect(items(combine.board)[0]).toEqual(['.', 'clay', 'salt']);
    expect(out.state.made.clay).toBe(1);
    expect(out.state.movesLeft).toBe(4);
    // Every frame after the swap that settled is a full board.
    const last = out.steps[out.steps.length - 1];
    expect(last.board.flat().every(Boolean)).toBe(true);
  });

  it('chains: clay next to a kiln becomes a brick, which is collected', () => {
    // Swapping water up into the gap makes clay at [0,1], right above the kiln.
    const b = grid([
      ['rock', 'salt', 'water'],
      ['salt', 'kiln', 'salt'],
      ['salt', 'rock', 'salt'],
    ]);
    const out = play(POTTERY, state(b), [0, 2], [0, 1])!;
    const combines = out.steps.filter((s) => s.kind === 'combine').flatMap((s) => s.made ?? []);
    expect(combines.map((m) => m.item)).toContain('brick');
    expect(combines.find((m) => m.item === 'brick')?.collected).toBe(true);
    expect(out.state.status).toBe('won');
    expect(play(POTTERY, out.state, [0, 0], [0, 1])).toBeNull();
    expect(goalProgress(POTTERY, out.state)).toEqual([{ item: 'brick', count: 1, have: 1 }]);
  });

  it('runs out of moves', () => {
    const out = play(POTTERY, state(board, { movesLeft: 1, made: {} }), [0, 2], [0, 1])!;
    if (!out.state.made.brick) expect(out.state.status).toBe('lost');
  });

  it('reshuffles a board with no legal swap', () => {
    // Rock and water only: after the move, whatever's left must be playable.
    const level: MatchLevel = { ...POTTERY, base: ['rock', 'salt'], goals: [{ item: 'brick', count: 99 }], moves: 99 };
    let s = state(
      grid([
        ['rock', 'salt', 'water'],
        ['salt', 'salt', 'salt'],
        ['salt', 'salt', 'salt'],
      ]),
      { movesLeft: 99 },
    );
    const out = play(level, s, [0, 2], [0, 1])!;
    s = out.state;
    const index = recipeIndex(level);
    // Salt and rock alone never pair, so the reshuffle has to deal fresh tiles.
    expect(out.steps.some((st) => st.kind === 'shuffle') || hasMove(s.board, index)).toBe(true);
  });
});

describe('longer recipes', () => {
  // T-0825: three and four ingredients in a straight run, any order.
  const KITCHEN: MatchLevel = {
    id: 'k',
    title: 'Kitchen',
    base: ['cucumber', 'vinegar', 'salt', 'rock'],
    recipes: [
      { parts: ['cucumber', 'salt', 'vinegar'], makes: 'pickle' },
      { parts: ['salt', 'vinegar'], makes: 'brine' },
      { parts: ['cucumber', 'pickle', 'rock', 'salt'], makes: 'jar' },
    ],
    goals: [{ item: 'jar', count: 1 }],
    moves: 5,
  };
  const index = recipeIndex(KITCHEN);
  const R4 = ['rock', 'rock', 'rock', 'rock'];

  it('match a set in any order', () => {
    expect(makes(index, 'vinegar', 'cucumber', 'salt')).toBe('pickle');
    expect(makes(index, 'salt', 'vinegar')).toBe('brine');
    expect(makes(index, 'salt', 'cucumber')).toBeNull();
  });

  it('find runs in a row or a column, the longer recipe first, the result in the middle', () => {
    const row = findGroups(grid([['rock', 'salt', 'vinegar', 'cucumber'], R4, R4, R4]), index, []);
    // salt + vinegar alone would be brine; the whole run makes a pickle.
    expect(row).toEqual([{ cells: [[0, 1], [0, 2], [0, 3]], keep: [0, 2], makes: 'pickle' }]);
    const col = findGroups(grid([['cucumber', 'rock', 'rock', 'rock'], ['salt', 'rock', 'rock', 'rock'], ['pickle', 'rock', 'rock', 'rock'], R4]), index, []);
    // Four in a column: the later of the two middles.
    expect(col).toEqual([{ cells: [[0, 0], [1, 0], [2, 0], [3, 0]], keep: [2, 0], makes: 'jar' }]);
    // Not in a straight line: no run.
    expect(findGroups(grid([['salt', 'cucumber'], ['rock', 'vinegar']]), index, [])).toEqual([]);
  });

  it('are legal swaps when the swap completes a run, and the result lands where the tile moved', () => {
    const board = grid([
      ['cucumber', 'salt', 'rock'],
      ['rock', 'rock', 'vinegar'],
      ['rock', 'rock', 'rock'],
    ]);
    expect(isLegal(board, index, [1, 2], [0, 2])).toBe(true);
    const out = play({ ...KITCHEN, goals: [{ item: 'pickle', count: 1 }] }, state(board), [1, 2], [0, 2])!;
    const combine = out.steps.find((st) => st.kind === 'combine')!;
    expect(combine.made?.[0]).toEqual({ item: 'pickle', at: [0, 2], collected: false });
    expect(out.state.made.pickle).toBe(1);
  });

  it('count toward the chain depth', () => {
    const depth = (id: string) => chainDepth(MATCH_LEVELS.find((l) => l.id === id)!);
    expect(depth('bread')).toBe(3);
    expect(depth('brewery')).toBe(2);
    expect(depth('pickles')).toBe(1);
  });
});

describe('legal swaps and dead boards (T-0827)', () => {
  it('checking runs through the moved tiles agrees with a whole-board scan', () => {
    for (const level of MATCH_LEVELS) {
      const index = recipeIndex(level);
      let s = newGame(level, 5);
      for (let move = 0; move < 6 && s.status === 'playing'; move++) {
        for (let r = 0; r < s.size; r++) {
          for (let c = 0; c < s.size; c++) {
            for (const b of [[r, c + 1], [r + 1, c]] as const) {
              if (b[0] >= s.size || b[1] >= s.size) continue;
              const g = s.board.map((row) => row.slice());
              [g[r][c], g[b[0]][b[1]]] = [g[b[0]][b[1]], g[r][c]];
              const touched = findGroups(g, index, [b, [r, c]]).some((grp) =>
                grp.cells.some(([gr, gc]) => (gr === r && gc === c) || (gr === b[0] && gc === b[1])),
              );
              expect(isLegal(s.board, index, [r, c], b), `${level.id} ${r},${c}`).toBe(touched);
            }
          }
        }
        const h = hint(level, s)!;
        s = play(level, s, h[0], h[1])!.state;
      }
    }
  });

  it('a refill rarely leaves no move to make', () => {
    for (const level of MATCH_LEVELS) {
      let moves = 0;
      let shuffles = 0;
      for (let seed = 1; seed <= 4; seed++) {
        let s = newGame(level, seed);
        while (s.status === 'playing') {
          const h = hint(level, s)!;
          const out = play(level, s, h[0], h[1])!;
          moves++;
          if (out.steps.some((st) => st.kind === 'shuffle')) shuffles++;
          s = out.state;
        }
      }
      // Under 1% of moves over many games (T-0834); four games leave room for a stray one.
      expect(shuffles / moves, level.id).toBeLessThan(0.04);
    }
  });
});

describe('stars', () => {
  const level = { ...POTTERY, moves: 20 };
  it('rate a win by the moves to spare', () => {
    const at = (movesLeft: number, status: MatchState['status'] = 'won') => starsFor(level, state(grid([['rock']]), { movesLeft, status }));
    expect(at(6)).toBe(3);
    expect(at(5)).toBe(2);
    expect(at(3)).toBe(2);
    expect(at(2)).toBe(1);
    expect(at(0)).toBe(1);
    expect(at(9, 'lost')).toBe(0);
  });

  it('count chain bonuses as spare moves, up to the budget', () => {
    const won = (movesLeft: number, chainBonus: number) => state(grid([['rock']]), { movesLeft, chainBonus, status: 'won' });
    expect(spareMoves(level, won(3, 2))).toBe(5);
    expect(starsFor(level, won(3, 3))).toBe(3);
    expect(starsFor(level, won(2, 0))).toBe(1);
    // Chains add at most the 2-star margin (3 of 20): never three stars alone.
    expect(spareMoves(level, won(0, 9))).toBe(3);
    expect(starsFor(level, won(0, 9))).toBe(2);
    expect(spareMoves(level, won(19, 3))).toBe(20);
    expect([starNeeds(level, 2), starNeeds(level, 3)]).toEqual([3, 6]);
    // 30% of 10 is 3 exactly, not a float that rounds up to 4.
    expect(starNeeds({ ...level, moves: 10 }, 3)).toBe(3);
  });

  it('keep the best per level', () => {
    expect(readStars('', 2)).toBe(0);
    expect(readStars('3x1', 1)).toBe(0);
    expect(raiseStars('', 2, 2)).toBe('002');
    expect(raiseStars('302', 2, 1)).toBe('302');
    expect(raiseStars('302', 1, 3)).toBe('332');
  });
});

describe('chains', () => {
  it('measure the depth of a level\'s recipes', () => {
    const depth = (id: string) => chainDepth(MATCH_LEVELS.find((l) => l.id === id)!);
    expect(depth('pottery')).toBe(2);
    expect(depth('bakery')).toBe(3);
    expect(depth('workshop')).toBe(2); // saw + tree remakes wood, a base item
    expect(depth('foundry')).toBe(1);
    expect(depth('birthday')).toBe(4);
  });

  it('number each combine round and earn a bonus from a long one', () => {
    const level = MATCH_LEVELS.find((l) => l.id === 'bakery')!;
    let longest = 0;
    for (let seed = 1; seed <= 10; seed++) {
      let s = newGame(level, seed);
      while (s.status === 'playing') {
        const h = hint(level, s)!;
        const out = play(level, s, h[0], h[1])!;
        const rounds = out.steps.filter((st) => st.kind === 'combine').map((st) => st.round);
        expect(rounds).toEqual(rounds.map((_, i) => i + 1));
        expect((out.state.chainBonus ?? 0) - (s.chainBonus ?? 0)).toBe(rounds.length >= bonusRounds(level) ? 1 : 0);
        longest = Math.max(longest, rounds.length);
        s = out.state;
      }
    }
    // Bakery's three-step recipe chain makes long chains common.
    expect(longest).toBeGreaterThanOrEqual(bonusRounds(level));
  });
});

describe('hint', () => {
  it('suggests a legal swap', () => {
    const level = MATCH_LEVELS[0];
    const s = newGame(level, 3);
    const h = hint(level, s)!;
    expect(isLegal(s.board, recipeIndex(level), h[0], h[1])).toBe(true);
  });
});

describe('the starter levels', () => {
  it('use only known items, and each pair makes one thing', () => {
    for (const level of MATCH_LEVELS) {
      const names = [...level.base, ...level.recipes.flatMap((r) => [...r.parts, r.makes]), ...level.goals.map((g) => g.item)];
      for (const n of names) expect(MATCH_ITEMS[n], `${level.id}: ${n}`).toBeDefined();
      expect(recipeIndex(level).size).toBe(level.recipes.length);
    }
  });

  // A bot that takes the hint every move wins most games: the move budgets
  // are tuned against this, with room left for players who don't plan. One
  // test a level, so each stays well inside the timeout.
  it.each(MATCH_LEVELS.map((l) => [l.id, l] as const))('%s is winnable by a simple bot', (_, level) => {
    let wins = 0;
    // The most goal items one swap made, cascades included (T-0820).
    let biggest = 0;
    // The longest cascade, and the most of the board one item ever held (T-0833).
    let longest = 0;
    let crowd = 0;
    const games = 20;
    for (let seed = 1; seed <= games; seed++) {
      let s = newGame(level, seed);
      while (s.status === 'playing') {
        const h = hint(level, s);
        if (!h) break;
        const before = goalProgress(level, s).reduce((n, g) => n + g.have, 0);
        const r = play(level, s, h[0], h[1])!;
        s = r.state;
        longest = Math.max(longest, r.steps.filter((x) => x.kind === 'combine').length);
        const counts = new Map<string, number>();
        for (const t of s.board.flat()) counts.set(t.item, (counts.get(t.item) ?? 0) + 1);
        crowd = Math.max(crowd, ...counts.values());
        biggest = Math.max(biggest, goalProgress(level, s).reduce((n, g) => n + g.have, 0) - before);
      }
      if (s.status === 'won') wins++;
    }
    expect(wins / games).toBeGreaterThanOrEqual(0.6);
    // No single swap cascades through two thirds of a level's goal.
    const total = level.goals.reduce((n, g) => n + g.count, 0);
    expect(biggest).toBeLessThan(Math.max(2, (total * 2) / 3));
    // A cascade dies out well before the round cap (a dead-board revive once looped to it).
    expect(longest).toBeLessThan(20);
    // The refill keeps the board mixed: no item floods it (the filler once reached 85%).
    expect(crowd / (MATCH_SIZE * MATCH_SIZE)).toBeLessThan(0.6);
  });

  // Tiles a player mixes up at a glance never share a board (T-0833 playtest:
  // kiln and furnace, two red arches, read as each other).
  it('never put look-alike tiles on one board', () => {
    const lookAlikes = [['kiln', 'furnace']];
    for (const level of MATCH_LEVELS) {
      const onBoard = new Set([...level.base, ...level.recipes.map((r) => r.makes)]);
      for (const set of lookAlikes) expect(set.filter((x) => onBoard.has(x)).length, `${level.id}: ${set.join(', ')}`).toBeLessThan(2);
    }
  });
});
