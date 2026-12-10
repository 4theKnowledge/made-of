/**
 * Novelty dealer sim (T-0457): how many combines does a player make for
 * each item that's new to their collection, with and without the
 * novelty dealer? Plays whole "careers": a run of endless games where the
 * lifetime collection carries over, so later runs show what a returning
 * player sees. Both dealers play the same seeds.
 *
 *   npx tsx src/combine/__tests__/novelty-sim.ts [theme] [careers] [runs] [maxMoves]
 *
 * Reports per collection-coverage band (at run start):
 *   - combines per lifetime-new find (lower is better; the playtest
 *     complaint is ~50)
 *   - lifetime-new finds per 100 moves
 *   - runs that hit game over before the move cap
 */

import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import { newGame, reduce, type Action, type GameState } from "../engine";
import { matchAt, matchOn } from "../match";
import type { ThemeBundle } from "../types";
import type { ThemeKey } from "@made-of/core/combine/types";

interface Option {
  action: Action;
  out: string;
  size: number;
}

function options(state: GameState, bundle: ThemeBundle): Option[] {
  const out: Option[] = [];
  for (let s = 0; s < state.tray.length; s++) {
    const tile = state.tray[s];
    if (tile == null) continue;
    for (let i = 0; i < state.board.length; i++) {
      const m = state.board[i] == null
        ? matchAt(bundle, state.board, i, tile, state.n)
        : matchOn(bundle, state.board, i, tile, state.n);
      if (!m) continue;
      out.push({
        action: { type: state.board[i] == null ? "place" : "drop-on", slot: s, cell: i },
        out: m.recipe.out,
        size: m.recipe.all.length,
      });
    }
  }
  for (let j = 0; j < state.board.length; j++) {
    const tile = state.board[j];
    if (!tile) continue;
    for (const r of bundle.byIngredient.get(tile) ?? []) {
      if (r.all.length !== 1) continue;
      out.push({ action: { type: "promote", cell: j }, out: r.out, size: 1 });
    }
  }
  return out;
}

interface RunResult {
  coverage: number;
  combines: number;
  lifetimeNew: number;
  moves: number;
  gameOver: boolean;
  found: string[];
  missionsDone: number;
  level: number;
  score: number;
  score100: number;
  helpers: number;
}

function playRun(
  theme: ThemeKey,
  bundle: ThemeBundle,
  seed: number,
  lifetime: Set<string>,
  novelty: boolean,
  maxMoves: number,
  missions: boolean,
): RunResult {
  const mid = new Set(bundle.mid);
  const known = [...lifetime];
  let state = newGame(theme, bundle, {
    seed,
    size: 6,
    starterPool: known.filter((id) => mid.has(id)),
    lifetimeKnown: known,
    novelty,
    missions,
  }).state;
  const isNew = (id: string) => !lifetime.has(id) && !state.found.includes(id);
  // A player chasing missions values a make target above everything.
  const missionValue = (out: string) =>
    (state.missions ?? []).some(
      (m) =>
        (m.kind === "make" && m.target === out) ||
        (m.kind === "kind" && bundle.items.get(out)?.kind === m.target),
    )
      ? 3000
      : 0;
  const value = (o: Option) =>
    missionValue(o.out) +
    (isNew(o.out) ? 1000 : 0) +
    (state.found.includes(o.out) ? 0 : 100) +
    o.size * 10 +
    (bundle.terminal.has(o.out) ? 20 : 0);

  // Partners: for each tile, the tiles it shares a never-made recipe
  // with. A real player hunting new things puts parts next to each other.
  const base = new Set(bundle.base);
  const partnersOf = (tile: string): Set<string> => {
    const out = new Set<string>();
    for (const r of bundle.byIngredient.get(tile) ?? []) {
      if (r.all.length < 2 || (!isNew(r.out) && missionValue(r.out) === 0)) continue;
      if (!r.all.every((x) => base.has(x) || lifetime.has(x) || state.found.includes(x))) continue;
      for (const x of r.all) if (x !== tile) out.add(x);
    }
    return out;
  };
  const neighbours = (i: number): number[] => {
    const n = state.n;
    const r = Math.floor(i / n);
    const c = i % n;
    const out: number[] = [];
    if (r > 0) out.push(i - n);
    if (r < n - 1) out.push(i + n);
    if (c > 0) out.push(i - 1);
    if (c < n - 1) out.push(i + 1);
    return out;
  };
  /** Best placement that builds toward a new recipe, or a plain one. */
  const buildMove = (): { action: Action; score: number } | null => {
    let best: { action: Action; score: number } | null = null;
    for (let s = 0; s < state.tray.length; s++) {
      const tile = state.tray[s];
      if (tile == null) continue;
      const partners = partnersOf(tile);
      for (let i = 0; i < state.board.length; i++) {
        if (state.board[i] != null) continue;
        let score = 0;
        for (const j of neighbours(i)) {
          const v = state.board[j];
          if (v && partners.has(v)) score++;
        }
        if (!best || score > best.score) best = { action: { type: "place", slot: s, cell: i }, score };
      }
    }
    return best;
  };
  const fullness = () => state.board.filter(Boolean).length / state.board.length;

  let score100 = -1;
  let guard = 0;
  while (!state.over && state.moves < maxMoves && guard++ < maxMoves * 4) {
    let action: Action | null = null;
    if (state.choosing) {
      const opts = state.choosing.options;
      let best = 0;
      for (let k = 1; k < opts.length; k++) {
        if (isNew(opts[k].out) && !isNew(opts[best].out)) best = k;
      }
      action = { type: "choose", outputIndex: best };
    } else {
      const opts = options(state, bundle);
      opts.sort((a, b) => value(b) - value(a));
      const build = buildMove();
      if (opts.length && (isNew(opts[0].out) || missionValue(opts[0].out) > 0)) {
        action = opts[0].action;
      } else if (opts.length && fullness() > 0.7) {
        action = opts[0].action;
      } else if (build && build.score > 0) {
        action = build.action;
      } else if (opts.length) {
        action = opts[0].action;
      } else if (state.swaps > 0) {
        action = { type: "swap" };
      } else if (build) {
        action = build.action;
      } else {
        break;
      }
    }
    const res = reduce(state, bundle, action);
    if (state.moves < 100 && res.state.moves >= 100) score100 = res.state.score;
    for (const e of res.events) {
      if (e.type !== "mission-done") continue;
      const k = e.mission.kind;
      const cur = missionStats.get(k) ?? { n: 0, turns: 0 };
      cur.n++;
      cur.turns += res.state.moves - e.mission.dealtAt;
      missionStats.set(k, cur);
    }
    state = res.state;
  }
  // Missions still open at the end: how long they had been waiting.
  for (const m of state.missions ?? []) {
    const cur = missionOpen.get(m.kind) ?? { n: 0, turns: 0 };
    cur.n++;
    cur.turns += state.moves - m.dealtAt;
    missionOpen.set(m.kind, cur);
  }
  const lifetimeNew = state.found.filter((id) => !lifetime.has(id)).length;
  return {
    coverage: lifetime.size / bundle.outputs.size,
    combines: state.made,
    lifetimeNew,
    moves: state.moves,
    gameOver: state.over,
    found: state.found,
    missionsDone: state.missionsDone,
    level: state.chapter + 1,
    score: state.score,
    score100: score100 < 0 ? state.score : score100,
    helpers: state.mv + state.swaps + state.clears + state.hints + state.shore + state.pluck + state.pulls,
  };
}

/** Per mission kind: completions and total turns taken (whole sim). */
const missionStats = new Map<string, { n: number; turns: number }>();
const missionOpen = new Map<string, { n: number; turns: number }>();

const BANDS: Array<[string, number, number]> = [
  ["new player (<20%)", 0, 0.2],
  ["20–50%", 0.2, 0.5],
  ["50–80%", 0.5, 0.8],
  ["80%+", 0.8, 1.01],
];

function report(label: string, runs: RunResult[]): void {
  console.log(`\n== ${label} ==`);
  console.log("band                 runs  combines/new  new/100mv  game-over  avg moves  turns/mission  level   score  score@100  helpers");
  for (const [name, lo, hi] of BANDS) {
    const rs = runs.filter((r) => r.coverage >= lo && r.coverage < hi);
    if (!rs.length) continue;
    const combines = rs.reduce((a, r) => a + r.combines, 0);
    const news = rs.reduce((a, r) => a + r.lifetimeNew, 0);
    const moves = rs.reduce((a, r) => a + r.moves, 0);
    const over = rs.filter((r) => r.gameOver).length;
    const done = rs.reduce((a, r) => a + r.missionsDone, 0);
    const level = rs.reduce((a, r) => a + r.level, 0) / rs.length;
    const avg = (f: (r: RunResult) => number) => (rs.reduce((a, r) => a + f(r), 0) / rs.length).toFixed(0);
    console.log(
      `${name.padEnd(20)} ${String(rs.length).padStart(4)}  ${(news ? combines / news : Infinity).toFixed(1).padStart(12)}  ${((100 * news) / Math.max(1, moves)).toFixed(2).padStart(9)}  ${((100 * over) / rs.length).toFixed(0).padStart(8)}%  ${(moves / rs.length).toFixed(0).padStart(9)}  ${(done ? moves / done : Infinity).toFixed(1).padStart(13)}  ${level.toFixed(1).padStart(5)}  ${avg((r) => r.score).padStart(6)}  ${avg((r) => r.score100).padStart(9)}  ${avg((r) => r.helpers).padStart(7)}`,
    );
  }
}

function career(
  theme: ThemeKey,
  bundle: ThemeBundle,
  c: number,
  nRuns: number,
  novelty: boolean,
  maxMoves: number,
  missions: boolean,
): { runs: RunResult[]; finalCoverage: number } {
  const lifetime = new Set<string>();
  const runs: RunResult[] = [];
  for (let i = 0; i < nRuns; i++) {
    const seed = (0x5eed ^ (c * 7919) ^ (i * 2654435761)) | 0;
    const r = playRun(theme, bundle, seed, lifetime, novelty, maxMoves, missions);
    runs.push(r);
    for (const id of r.found) lifetime.add(id);
  }
  return { runs, finalCoverage: lifetime.size / bundle.outputs.size };
}

const theme = (process.argv[2] as ThemeKey) || "everything";
const nCareers = parseInt(process.argv[3] ?? "", 10) || 3;
const nRuns = parseInt(process.argv[4] ?? "", 10) || 25;
const maxMoves = parseInt(process.argv[5] ?? "", 10) || 300;

const bundle = buildThemeBundle(buildSnapshot(toRows(loadKnowledgeBase())), theme);
console.log(
  `${theme}: ${bundle.outputs.size} outputs, ${bundle.recipes.length} recipes. ${nCareers} careers × ${nRuns} runs, ≤${maxMoves} moves each.`,
);
const configs: Array<{ label: string; novelty: boolean; missions: boolean }> = [
  { label: "today (chapters, old dealer)", novelty: false, missions: false },
  { label: "G: novelty dealer", novelty: true, missions: false },
  { label: "G + B + C: novelty dealer + missions + lives", novelty: true, missions: true },
];
for (const cfg of configs) {
  const all: RunResult[] = [];
  const finals: number[] = [];
  const t0 = Date.now();
  for (let c = 0; c < nCareers; c++) {
    const { runs, finalCoverage } = career(theme, bundle, c, nRuns, cfg.novelty, maxMoves, cfg.missions);
    all.push(...runs);
    finals.push(finalCoverage);
  }
  report(cfg.label, all);
  if (cfg.missions) {
    for (const [k, v] of missionStats) {
      const o = missionOpen.get(k);
      console.log(`  ${k.padEnd(6)} done ${String(v.n).padStart(4)}  avg ${(v.turns / v.n).toFixed(1)} turns   open at end ${o?.n ?? 0} (avg waiting ${o ? (o.turns / o.n).toFixed(0) : "-"})`);
    }
  }
  console.log(
    `collection after ${nRuns} runs: ${finals.map((f) => `${(100 * f).toFixed(0)}%`).join(", ")}  (${((Date.now() - t0) / 1000).toFixed(0)}s)`,
  );
}
