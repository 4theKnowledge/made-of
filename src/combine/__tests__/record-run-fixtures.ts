/**
 * Record the Combine run fixtures (T-0499). See run-fixtures/format.ts.
 *
 *   npm run fixtures:record
 *
 * Builds each theme bundle from the seed knowledge base, freezes it to
 * JSON, then plays scripted runs on the frozen copy with a seeded bot.
 * The bot mixes sensible play (missions, the daily list, new finds, big
 * recipes) with every helper and undo, so the fixtures cover the whole
 * action set. Everything is seeded: running it twice on the same engine
 * writes identical files.
 *
 * Only run this after an intended engine change, in the same commit as
 * the ENGINE_VERSION bump. If the replay test fails and you did not mean
 * to change the engine, fix the engine instead.
 */

import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import { ENGINE_VERSION, newGame, reduce, type Action, type Event, type GameState } from "../engine";
import { matchAt, matchOn } from "../match";
import { serialiseBundle } from "../serialise";
import type { ThemeBundle } from "../types";
import type { Mode } from "@made-of/core/combine/types";
import { eventsHash, fingerprint, stateHash, summarise } from "./run-fixtures/fingerprint";
import { BUNDLE_DIR, FIXTURE_DIR, loadBundle, type FixtureStart, type RunFixture } from "./run-fixtures/format";

/* ---------- bot ---------- */

/** Small seeded PRNG for the bot's own choices, separate from the
 *  engine's rng so bot decisions never touch game state. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface BotStyle {
  /** Chance per turn of trying a helper instead of a combine. */
  chaos: number;
  /** Chance per turn of an undo (needs undos left). */
  undo: number;
  /** Stop after this many actions even if the run isn't over. */
  maxActions: number;
  /** Send `finish` at the end (banks a daily, ends an endless run). */
  finish: boolean;
}

interface Option {
  action: Action;
  out: string;
  size: number;
}

function combineOptions(state: GameState, bundle: ThemeBundle): Option[] {
  const out: Option[] = [];
  const sources: Array<{ tiles: Array<string | null>; source: "tray" | "hold" }> = [
    { tiles: state.tray, source: "tray" },
    { tiles: state.hold, source: "hold" },
  ];
  for (const { tiles, source } of sources) {
    for (let s = 0; s < tiles.length; s++) {
      const tile = tiles[s];
      if (tile == null) continue;
      for (let i = 0; i < state.board.length; i++) {
        const m = state.board[i] == null
          ? matchAt(bundle, state.board, i, tile, state.n)
          : matchOn(bundle, state.board, i, tile, state.n);
        if (!m) continue;
        out.push({
          action: { type: state.board[i] == null ? "place" : "drop-on", slot: s, cell: i, source },
          out: m.recipe.out,
          size: m.recipe.all.length,
        });
      }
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

function pickOne<T>(rand: () => number, xs: T[]): T | undefined {
  return xs.length ? xs[Math.floor(rand() * xs.length)] : undefined;
}

function helperAction(state: GameState, rand: () => number): Action | null {
  const filled = state.board.map((t, i) => (t ? i : -1)).filter((i) => i >= 0);
  const empty = state.board.map((t, i) => (t ? -1 : i)).filter((i) => i >= 0);
  const traySlots = state.tray.map((t, i) => (t ? i : -1)).filter((i) => i >= 0);
  const choices: Array<() => Action | null> = [
    () => (state.swaps > 0 ? { type: "swap" } : null),
    () => (state.hints > 0 ? { type: "hint" } : null),
    // T-0725: trade a mission card (never a challenge).
    () => {
      const i = (state.missions ?? []).findIndex((m) => !m.challenge);
      return (state.redraws ?? 0) > 0 && i >= 0 ? { type: "redraw-mission", index: i } : null;
    },
    () => {
      const c = pickOne(rand, filled);
      return state.clears > 0 && c != null ? { type: "clear", cell: c } : null;
    },
    () => {
      const from = pickOne(rand, filled);
      const to = pickOne(rand, empty);
      return state.mv > 0 && from != null && to != null ? { type: "move", from, to } : null;
    },
    () => {
      const c = pickOne(rand, filled);
      return state.shore > 0 && c != null ? { type: "shore", cell: c } : null;
    },
    () => {
      const c = state.shored.findIndex(Boolean);
      return c >= 0 ? { type: "unshore", cell: c } : null;
    },
    () => {
      const s = pickOne(rand, traySlots);
      return s != null && state.hold.some((h) => h == null) ? { type: "hold", slot: s } : null;
    },
    () => {
      const c = pickOne(rand, filled);
      return state.pluck > 0 && c != null ? { type: "pluck-hold", cell: c } : null;
    },
    () => {
      const item = pickOne(rand, state.history);
      return state.pulls > 0 && item ? { type: "pull", item } : null;
    },
    () => (rand() < 0.15 ? { type: "wipe-board" } : null),
  ];
  // Try a few at random; helpers that aren't available return null.
  for (let k = 0; k < 4; k++) {
    const a = pickOne(rand, choices)!();
    if (a) return a;
  }
  return null;
}

function playRun(
  bundle: ThemeBundle,
  start: FixtureStart,
  style: BotStyle,
  botSeed: number,
): { actions: Action[]; state: GameState; events: Event[]; initial: GameState } {
  const rand = mulberry32(botSeed);
  const first = newGame(start.theme, bundle, start);
  let state = first.state;
  const events: Event[] = [...first.events];
  const actions: Action[] = [];
  const wanted = (out: string) => {
    let v = 0;
    if (state.manifest?.includes(out) && !state.manifestFound.includes(out)) v += 5000;
    if (state.bonus?.includes(out) && !state.bonusFound.includes(out)) v += 2500;
    for (const m of state.missions ?? []) {
      if (m.kind === "make" && m.target === out) v += 3000;
      if (m.kind === "kind" && bundle.items.get(out)?.kind === m.target) v += 1500;
    }
    if (!state.found.includes(out)) v += 500;
    return v;
  };

  while (!state.over && actions.length < style.maxActions) {
    let action: Action | null = null;
    if (state.choosing) {
      if (state.choosing.cancellable && rand() < 0.1) action = { type: "cancel-choice" };
      else action = { type: "choose", outputIndex: Math.floor(rand() * state.choosing.options.length) };
    } else if (state.levelReward?.length) {
      // T-0720: take a level-up reward, as the app makes the player do.
      action = { type: "pick-reward", index: Math.floor(rand() * state.levelReward.length) };
    } else if (state.undos > 0 && state.lastSnapshot && rand() < style.undo) {
      action = { type: "undo" };
    } else if (rand() < style.chaos) {
      action = helperAction(state, rand);
    }
    if (!action) {
      const opts = combineOptions(state, bundle);
      if (opts.length) {
        opts.sort((a, b) => wanted(b.out) + b.size * 10 - (wanted(a.out) + a.size * 10));
        // Mostly the best move, sometimes a random one, like a person.
        action = rand() < 0.8 ? opts[0].action : pickOne(rand, opts)!.action;
      } else {
        const slot = state.tray.findIndex((t) => t != null);
        const empty = state.board.map((t, i) => (t ? -1 : i)).filter((i) => i >= 0);
        const cell = pickOne(rand, empty);
        if (slot >= 0 && cell != null) action = { type: "place", slot, cell };
        else action = helperAction(state, rand) ?? { type: "finish" };
      }
    }
    actions.push(action);
    const res = reduce(state, bundle, action);
    state = res.state;
    events.push(...res.events);
    if (action.type === "finish") break;
  }
  if (style.finish && !state.over) {
    const action: Action = { type: "finish" };
    actions.push(action);
    const res = reduce(state, bundle, action);
    state = res.state;
    events.push(...res.events);
  }
  return { actions, state, events, initial: first.state };
}

/* ---------- scenarios ---------- */

const snapshot = buildSnapshot(toRows(loadKnowledgeBase()));

function bundleFor(theme: string, mode: Mode): { name: string; bundle: ThemeBundle } {
  const name = `${theme}-${mode}`;
  const built = buildThemeBundle(snapshot, theme, 0, mode === "fast" ? "fast" : mode === "daily" ? "daily" : "endless");
  const frozen = serialiseBundle(built);
  // The seed loader gives recipes random UUIDs on every load. Swap them
  // for ids derived from the recipe itself, so recording twice on the
  // same engine and seed data writes identical files.
  const seen = new Map<string, number>();
  frozen.recipes = frozen.recipes.map((r) => {
    const key = `${r.out}|${[...r.all].sort().join("+")}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return { ...r, id: `r-${fingerprint(`${key}|${n}`)}` };
  });
  writeFileSync(join(BUNDLE_DIR, `${name}.json`), JSON.stringify(frozen));
  // Play on the frozen copy, exactly what the replay test will load.
  return { name, bundle: loadBundle(name) };
}

/** A daily list the bot can actually reach: play a practice pass of the
 *  same day with no list, then take the first things it made as the core
 *  and later, bigger makes as the bonus row. */
function dailyLists(bundle: ThemeBundle, day: string, botSeed: number): { manifest: string[]; bonus: string[] } {
  const practice = playRun(
    bundle,
    { theme: bundle.theme.k, mode: "daily", daily: day, size: 6, seed: seedOf(day) },
    { chaos: 0, undo: 0, maxActions: 120, finish: false },
    botSeed + 1000,
  ).state;
  const parts = (id: string) => Math.min(...bundle.recipes.filter((r) => r.out === id).map((r) => r.all.length));
  const manifest = practice.found.slice(0, 4);
  const bonus = practice.found.filter((id) => !manifest.includes(id) && parts(id) >= 3).slice(0, 3);
  return { manifest, bonus };
}

function seedOf(day: string): number {
  return Number(day.replaceAll("-", ""));
}

/** A returning player's collection: the first `n` outputs, sorted. */
function collection(bundle: ThemeBundle, n: number): string[] {
  return [...bundle.outputs].sort().slice(0, n);
}

interface Scenario {
  name: string;
  description: string;
  bundle: { name: string; bundle: ThemeBundle };
  start: FixtureStart;
  style: BotStyle;
  botSeed: number;
}

mkdirSync(BUNDLE_DIR, { recursive: true });
for (const f of readdirSync(FIXTURE_DIR)) if (f.endsWith(".json")) rmSync(join(FIXTURE_DIR, f));
for (const f of readdirSync(BUNDLE_DIR)) if (f.endsWith(".json")) rmSync(join(BUNDLE_DIR, f));

const everythingEndless = bundleFor("everything", "endless");
const everythingFast = bundleFor("everything", "fast");
const everythingDaily = bundleFor("everything", "daily");
// Everyday has no members in the seed data (membership lives in Postgres,
// T-0383 era), so every fixture plays Everything. Add other themes here
// once the seed data carries their membership.

const calm: BotStyle = { chaos: 0.05, undo: 0.01, maxActions: 250, finish: false };
const busy: BotStyle = { chaos: 0.35, undo: 0.05, maxActions: 250, finish: false };
const long: BotStyle = { chaos: 0.1, undo: 0.02, maxActions: 1200, finish: false };

function endless(theme: { name: string; bundle: ThemeBundle }, seed: number, lifetime: string[]): FixtureStart {
  const mid = new Set(theme.bundle.mid);
  return {
    theme: theme.bundle.theme.k,
    mode: "endless",
    daily: null,
    size: 6,
    seed,
    lifetimeKnown: lifetime,
    starterPool: lifetime.length ? lifetime.filter((id) => mid.has(id)) : undefined,
  };
}

function daily(theme: { name: string; bundle: ThemeBundle }, day: string, botSeed: number): FixtureStart {
  const { manifest, bonus } = dailyLists(theme.bundle, day, botSeed);
  return {
    theme: theme.bundle.theme.k,
    mode: "daily",
    daily: day,
    size: 6,
    seed: seedOf(day),
    manifest,
    manifestPartnerBias: 0.5,
    bonus,
  };
}

const scenarios: Scenario[] = [
  { name: "endless-fresh-a", description: "Everything, new player, steady play.", bundle: everythingEndless, start: endless(everythingEndless, 101, []), style: calm, botSeed: 1 },
  { name: "endless-fresh-b", description: "Everything, new player, steady play, another seed.", bundle: everythingEndless, start: endless(everythingEndless, 202, []), style: calm, botSeed: 2 },
  { name: "endless-fresh-c", description: "Everything, new player, finishes the run by hand.", bundle: everythingEndless, start: endless(everythingEndless, 303, []), style: { ...calm, maxActions: 120, finish: true }, botSeed: 3 },
  { name: "endless-returning-small", description: "Everything, returning player with 40 items collected (novelty dealer, missions).", bundle: everythingEndless, start: endless(everythingEndless, 404, collection(everythingEndless.bundle, 40)), style: calm, botSeed: 4 },
  { name: "endless-returning-large", description: "Everything, returning player with 200 items collected.", bundle: everythingEndless, start: endless(everythingEndless, 505, collection(everythingEndless.bundle, 200)), style: calm, botSeed: 5 },
  { name: "endless-helpers-a", description: "Everything, uses every helper often.", bundle: everythingEndless, start: endless(everythingEndless, 606, []), style: busy, botSeed: 6 },
  { name: "endless-helpers-b", description: "Everything, uses every helper often, returning player.", bundle: everythingEndless, start: endless(everythingEndless, 707, collection(everythingEndless.bundle, 80)), style: busy, botSeed: 7 },
  { name: "endless-undo", description: "Everything, undoes a lot.", bundle: everythingEndless, start: endless(everythingEndless, 808, []), style: { ...calm, undo: 0.3 }, botSeed: 8 },
  { name: "endless-to-game-over-a", description: "Everything, plays until the run ends (lives or a full board).", bundle: everythingEndless, start: endless(everythingEndless, 909, []), style: long, botSeed: 9 },
  { name: "endless-to-game-over-b", description: "Everything, plays to the end, returning player.", bundle: everythingEndless, start: endless(everythingEndless, 1010, collection(everythingEndless.bundle, 60)), style: long, botSeed: 10 },
  { name: "endless-pull-heavy", description: "Everything, returning player who leans on helpers and pulls from history.", bundle: everythingEndless, start: endless(everythingEndless, 1111, collection(everythingEndless.bundle, 120)), style: { ...busy, chaos: 0.5 }, botSeed: 11 },
  { name: "endless-random-ish", description: "Everything, a careless player: helpers, undo and random picks.", bundle: everythingEndless, start: endless(everythingEndless, 1212, []), style: { chaos: 0.25, undo: 0.15, maxActions: 300, finish: false }, botSeed: 12 },
  { name: "fast-a", description: "Fast mode, steady play, banked with finish (the clock is client-side).", bundle: everythingFast, start: { theme: "everything", mode: "fast", daily: null, size: 6, seed: 1313 }, style: { ...calm, maxActions: 150, finish: true }, botSeed: 13 },
  { name: "fast-b", description: "Fast mode, helpers, banked with finish.", bundle: everythingFast, start: { theme: "everything", mode: "fast", daily: null, size: 6, seed: 1414 }, style: { ...busy, maxActions: 150, finish: true }, botSeed: 14 },
  { name: "fast-c", description: "Fast mode, a short run that stops mid-way (a resumed run).", bundle: everythingFast, start: { theme: "everything", mode: "fast", daily: null, size: 6, seed: 1515 }, style: { ...calm, maxActions: 40 }, botSeed: 15 },
  { name: "daily-core-then-bank", description: "Daily: completes the core list early and finds a bonus item, then plays until the run ends.", bundle: everythingDaily, start: daily(everythingDaily, "2026-12-01", 16), style: { ...calm, maxActions: 400, finish: true }, botSeed: 16 },
  { name: "daily-core-and-bonus", description: "Daily: plays on after the core for the bonus row.", bundle: everythingDaily, start: daily(everythingDaily, "2026-12-02", 17), style: { ...calm, maxActions: 600 }, botSeed: 17 },
  { name: "daily-helpers", description: "Daily: heavy helper and undo use; completes the core, then the board fills.", bundle: everythingDaily, start: daily(everythingDaily, "2026-12-03", 18), style: { ...busy, maxActions: 400, finish: true }, botSeed: 18 },
  { name: "daily-short", description: "Daily: a few moves then stops (a resumed run).", bundle: everythingDaily, start: daily(everythingDaily, "2026-12-04", 19), style: { ...calm, maxActions: 15 }, botSeed: 19 },
  { name: "daily-no-list", description: "Daily with no core list (pre-manifest days still replay).", bundle: everythingDaily, start: { theme: "everything", mode: "daily", daily: "2026-12-05", size: 6, seed: 20261205 }, style: { ...calm, maxActions: 200, finish: true }, botSeed: 20 },
];

for (const sc of scenarios) {
  const { actions, state, events, initial } = playRun(sc.bundle.bundle, sc.start, sc.style, sc.botSeed);
  const fixture: RunFixture = {
    name: sc.name,
    description: sc.description,
    engineVersion: ENGINE_VERSION,
    bundle: sc.bundle.name,
    start: sc.start,
    actions,
    expect: {
      initialStateHash: stateHash(initial),
      finalStateHash: stateHash(state),
      eventsHash: eventsHash(events),
      summary: summarise(state, events),
    },
  };
  writeFileSync(join(FIXTURE_DIR, `${sc.name}.json`), JSON.stringify(fixture, null, 1) + "\n");
  const s = fixture.expect.summary;
  console.log(
    `${sc.name.padEnd(26)} actions ${String(actions.length).padStart(4)}  score ${String(s.score).padStart(6)}  found ${String(s.found).padStart(3)}  over ${s.over}  manifest ${s.manifestFound}  bonus ${s.bonusFound}  missions ${s.missionsDone}`,
  );
}
