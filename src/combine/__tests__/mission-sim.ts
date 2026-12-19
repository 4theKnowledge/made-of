/**
 * Endless mission sim (T-0839): plays whole endless games with a greedy,
 * mission-chasing player and reports, per level, how missions go. Runs on a
 * theme export from `scripts/export-theme-snapshot.ts` (prod content has
 * sub-kinds; the seed data doesn't), or on the seed data when no file is given.
 *
 *   npx tsx src/combine/__tests__/mission-sim.ts [snapshot.json|-] [runs=40] [maxMoves=1500] [--start=N] [--career=K] [--chains]
 *
 * --start=N   begin every game at level N (a head start)
 * --career=K  play K games in a row per seed, carrying the collection over;
 *             only the last game is reported
 * --chains    deal chain missions at weight 0.1 (Task 7's measurement)
 *
 * Per level: cards dealt, % done in time, turns per done card, distinct make
 * targets, mean make depth, % of cards in the focus. Then how many games
 * reached level 10, and make targets dealt that no game ever finished.
 */
import { readFileSync } from "node:fs";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { assembleBundle, buildThemeBundle } from "../data";
import { newGame, reduce, type Action, type GameState } from "../engine";
import { matchAt, matchOn } from "../match";
import { KIND_WEIGHTS, isFinishedThing, isOfKind, missionTargets, type Mission } from "../missions";
import { reachFrom, runHave } from "@made-of/core/combine/engine/reach";
import type { CombineItem, CombineRecipe, ThemeMeta } from "@made-of/core/combine/types";
import type { ThemeBundle } from "../types";

/** A bundle from an export file. */
export function loadSnapshotBundle(path: string): ThemeBundle {
  const raw = JSON.parse(readFileSync(path, "utf8")) as { meta: ThemeMeta; recipes: CombineRecipe[]; items: [string, CombineItem][] };
  return assembleBundle(raw.meta, raw.recipes, new Map(raw.items));
}

interface LevelStats {
  dealt: number;
  done: number;
  turns: number;
  targets: Set<string>;
  depthSum: number;
  makes: number;
  inFocus: number;
}

function options(state: GameState, bundle: ThemeBundle): { action: Action; out: string }[] {
  const out: { action: Action; out: string }[] = [];
  for (let s = 0; s < state.tray.length; s++) {
    const tile = state.tray[s];
    if (tile == null) continue;
    for (let i = 0; i < state.board.length; i++) {
      const m = state.board[i] == null ? matchAt(bundle, state.board, i, tile, state.n) : matchOn(bundle, state.board, i, tile, state.n);
      if (m) out.push({ action: { type: state.board[i] == null ? "place" : "drop-on", slot: s, cell: i }, out: m.recipe.out });
    }
  }
  // One-part recipes are made by promoting a board tile (mammals → cow).
  for (let j = 0; j < state.board.length; j++) {
    const tile = state.board[j];
    if (!tile) continue;
    for (const rc of bundle.byIngredient.get(tile) ?? []) if (rc.all.length === 1) out.push({ action: { type: "promote", cell: j }, out: rc.out });
  }
  return out;
}

function neighbours(n: number, i: number): number[] {
  const r = Math.floor(i / n);
  const c = i % n;
  return [r > 0 ? i - n : -1, r < n - 1 ? i + n : -1, c > 0 ? i - 1 : -1, c < n - 1 ? i + 1 : -1].filter((x) => x >= 0);
}

function main() {
  const args = process.argv.slice(2);
  const flag = (name: string) => args.find((a) => a.startsWith(`--${name}`));
  const num = (name: string, d: number) => {
    const f = flag(name);
    return f && f.includes("=") ? Number(f.split("=")[1]) : d;
  };
  const pos = args.filter((a) => !a.startsWith("--"));
  const bundle = pos[0] && pos[0] !== "-" ? loadSnapshotBundle(pos[0]) : buildThemeBundle(buildSnapshot(toRows(loadKnowledgeBase())), "everything");
  const runs = Number(pos[1] ?? 40);
  const maxMoves = Number(pos[2] ?? 1500);
  const start = num("start", 1);
  const career = num("career", 1);
  if (flag("chains")) KIND_WEIGHTS.push(["chain", 0.1]);

  const levels = new Map<number, LevelStats>();
  const level = (l: number) => {
    let s = levels.get(l);
    if (!s) levels.set(l, (s = { dealt: 0, done: 0, turns: 0, targets: new Set(), depthSum: 0, makes: 0, inFocus: 0 }));
    return s;
  };
  const kindDone = new Map<string, { dealt: number; done: number }>();
  const dealtTargets = new Set<string>();
  const byDepth = new Map<number, { dealt: number; done: number; turns: number }>();
  const doneTargets = new Set<string>();
  let reached10 = 0;

  for (let run = 0; run < runs; run++) {
    const lifetime = new Set<string>();
    for (let game = 0; game < career; game++) {
      const report = game === career - 1;
      let state = newGame("everything", bundle, { seed: 1000 + run * 31 + game, size: 6, lifetimeKnown: [...lifetime], ...(start > 1 ? { startLevel: start } : {}) }).state;
      const seen = new Map<number, Mission>();
      const note = (m: Mission) => {
        if (seen.has(m.id) || !report) return;
        seen.set(m.id, m);
        const s = level(state.chapter + 1);
        s.dealt++;
        const kd = kindDone.get(m.kind) ?? { dealt: 0, done: 0 };
        kd.dealt++;
        kindDone.set(m.kind, kd);
        if (state.focus && ((m.kind === "make" && m.target && isOfKind(bundle, m.target, state.focus)) || (m.kind === "kind" && m.target === state.focus))) s.inFocus++;
        if (m.kind === "make" && m.target) {
          s.targets.add(m.target);
          s.makes++;
          s.depthSum += m.depth ?? 1;
          const bd = byDepth.get(m.depth ?? 1) ?? { dealt: 0, done: 0, turns: 0 };
          bd.dealt++;
          byDepth.set(m.depth ?? 1, bd);
          dealtTargets.add(m.target);
        }
      };
      for (const m of state.missions ?? []) note(m);
      let guard = 0;
      while (!state.over && state.moves < maxMoves && guard++ < maxMoves * 4) {
        const missions = state.missions ?? [];
        const steps = new Set(missionTargets(missions, reachFrom(bundle, runHave(state, bundle))));
        const advances = (out: string) =>
          missions.some(
            (m) =>
              (m.kind === "make" && m.target === out) ||
              (m.kind === "kind" && isOfKind(bundle, out, m.target)) ||
              (m.kind === "fresh" && !state.found.includes(out)) ||
              (m.kind === "ship" && isFinishedThing(bundle, out)),
          );
        const value = (out: string) => (advances(out) ? 3000 : 0) + (steps.has(out) ? 1500 : 0) + (state.found.includes(out) ? 0 : 200) + (bundle.terminal.has(out) ? 20 : 0);
        let action: Action | null = null;
        if (state.levelReward?.length) action = { type: "pick-reward", index: 0 };
        else if (state.choosing) {
          // Pick the output a mission wants (a promote picker or a shared recipe).
          const o = state.choosing.options;
          let best = 0;
          for (let k = 1; k < o.length; k++) if (value(o[k].out) > value(o[best].out)) best = k;
          action = { type: "choose", outputIndex: best };
        }
        else {
          const opts = options(state, bundle).sort((a, b) => value(b.out) - value(a.out));
          if (opts.length && (value(opts[0].out) >= 1500 || state.board.filter(Boolean).length > state.board.length * 0.7)) action = opts[0].action;
          else {
            // Place a tile next to a partner on some step's or target's recipe.
            const want = new Set<string>();
            for (const out of [...steps, ...missions.filter((m) => m.kind === "make" && m.target).map((m) => m.target!)])
              for (const rc of bundle.recipes) if (rc.out === out) for (const p of rc.all) want.add(p);
            let best: { action: Action; score: number } | null = null;
            for (let s = 0; s < state.tray.length; s++) {
              const tile = state.tray[s];
              if (tile == null) continue;
              for (let i = 0; i < state.board.length; i++) {
                if (state.board[i] != null) continue;
                const score = (want.has(tile) ? 2 : 0) + neighbours(state.n, i).filter((j) => state.board[j] && want.has(state.board[j]!)).length;
                if (!best || score > best.score) best = { action: { type: "place", slot: s, cell: i }, score };
              }
            }
            action = opts.length && (!best || best.score === 0) ? opts[0].action : best?.action ?? (state.swaps > 0 ? { type: "swap" } : null);
          }
        }
        if (!action) break;
        const before = state;
        const res = reduce(state, bundle, action);
        if (res.state === before) break;
        for (const e of res.events) {
          if (e.type === "mission-done" && report) {
            const s = level(before.chapter + 1);
            s.done++;
            s.turns += res.state.moves - e.mission.dealtAt;
            const kd = kindDone.get(e.mission.kind)!;
            if (kd) kd.done++;
            if (e.mission.kind === "make" && e.mission.target) {
              doneTargets.add(e.mission.target);
              const bd = byDepth.get(e.mission.depth ?? 1);
              if (bd) {
                bd.done++;
                bd.turns += res.state.moves - e.mission.dealtAt;
              }
            }
          }
        }
        state = res.state;
        for (const m of state.missions ?? []) note(m);
      }
      for (const id of state.found) lifetime.add(id);
      if (report && state.chapter + 1 >= 10) reached10++;
    }
  }

  console.log(`mission sim: ${runs} runs, start ${start}, career ${career}${flag("chains") ? ", chains" : ""}`);
  for (const l of [...levels.keys()].sort((a, b) => a - b)) {
    const s = levels.get(l)!;
    if (s.dealt < 3) continue;
    console.log(
      `L${l}\tdealt ${s.dealt}\tdone ${Math.round((100 * s.done) / s.dealt)}%\tturns ${(s.turns / Math.max(1, s.done)).toFixed(1)}\tdistinct ${s.targets.size}\tdepth ${(s.depthSum / Math.max(1, s.makes)).toFixed(2)}\tfocus ${Math.round((100 * s.inFocus) / s.dealt)}%`,
    );
  }
  for (const [k, v] of kindDone) console.log(`kind ${k}: ${v.done}/${v.dealt} done (${Math.round((100 * v.done) / Math.max(1, v.dealt))}%)`);
  for (const d of [...byDepth.keys()].sort()) {
    const v = byDepth.get(d)!;
    console.log(`make depth ${d}: ${v.done}/${v.dealt} done (${Math.round((100 * v.done) / Math.max(1, v.dealt))}%), ${(v.turns / Math.max(1, v.done)).toFixed(1)} turns each`);
  }
  console.log(`reached level 10: ${reached10}/${runs}`);
  console.log(`make targets never finished: ${[...dealtTargets].filter((t) => !doneTargets.has(t)).length} of ${dealtTargets.size}`);
}

if (process.argv[1]?.endsWith("mission-sim.ts")) main();
