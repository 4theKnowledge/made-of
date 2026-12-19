import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import { HELPER_CAP, holdCapacity, newGame, reduce, streakBonus, type GameState } from "../engine";
import { reachFrom, runHave } from "@made-of/core/combine/engine/reach";
import { CHALLENGE_EVERY, MISSION_SLOTS, MISSIONS_PER_LEVEL, ROOT_KINDS, advanceMission, drawMission, isChallengeLevel, startLevels, type Mission } from "../missions";

const everything = buildThemeBundle(buildSnapshot(toRows(loadKnowledgeBase())), "everything");

function fresh(seed: number, extra: Parameters<typeof newGame>[2] = {}): GameState {
  return newGame("everything", everything, { seed, size: 6, ...extra }).state;
}

describe("endless missions (T-0458)", () => {
  it("deals three missions in endless only", () => {
    const s = fresh(1);
    expect(s.missions).toHaveLength(MISSION_SLOTS);
    expect(fresh(1, { daily: "2026-12-09" }).missions).toBeNull();
    expect(fresh(1, { missions: false }).missions).toBeNull();
  });

  it("is deterministic for a seed", () => {
    expect(fresh(7).missions).toEqual(fresh(7).missions);
  });

  it("never shows two missions for the same target", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const ts = fresh(seed).missions!.map((m) => m.target).filter(Boolean);
      expect(new Set(ts).size).toBe(ts.length);
    }
  });

  it("make missions target something the player can make from raw parts or known items", () => {
    const base = new Set(everything.base);
    for (let seed = 1; seed <= 40; seed++) {
      const s = fresh(seed);
      const ok = new Set([...base, ...s.board.filter((x): x is string => x != null)]);
      for (const m of s.missions!) {
        if (m.kind !== "make") continue;
        const makeable = everything.recipes.some((r) => r.out === m.target && r.all.every((x) => ok.has(x)));
        expect(makeable).toBe(true);
      }
    }
  });

  it("deals and counts sub-kind missions only when the bundle has sub-kinds (T-0802)", () => {
    // Before sub-kinds, no mission ever targets one.
    for (let seed = 1; seed <= 30; seed++) for (const m of fresh(seed).missions!) expect(m.target === "drink" && m.kind === "kind").toBe(false);
    // Give every made food a sub-kind: half drinks, half dishes.
    const items = new Map(everything.items);
    let i = 0;
    for (const [id, it] of items) if (it.kind === "food") items.set(id, { ...it, subkind: i++ % 2 ? "drink" : "dish" });
    const withSubs = { ...everything, items };
    const subs = new Set(["drink", "dish"]);
    let dealt = 0;
    for (let seed = 1; seed <= 200 && !dealt; seed++) {
      const s = newGame("everything", withSubs, { seed, size: 6 }).state;
      for (let n = 0; n < 40 && !dealt; n++) {
        const m = drawMission({ bundle: withSubs, rng: s.rng, found: [...items.keys()], lifetimeKnown: [], active: [], board: s.board, hold: s.hold, nextId: n, moves: 0, level: 0, deadlines: false, reach: reachFrom(withSubs, new Set(withSubs.base)) });
        if (m?.kind === "kind" && m.target && subs.has(m.target)) dealt++;
      }
    }
    expect(dealt).toBeGreaterThan(0);
    const drink = [...items.values()].find((x) => x.subkind === "drink")!;
    const dish = [...items.values()].find((x) => x.subkind === "dish")!;
    const m: Mission = { id: 1, kind: "kind", target: "drink", need: 2, have: 0, reward: 100, helper: null, dealtAt: 0, turns: null };
    expect(advanceMission(m, withSubs, { out: dish.id, uniqueFind: false, mult: 1, shipped: false })).toBe(false);
    expect(advanceMission(m, withSubs, { out: drink.id, uniqueFind: false, mult: 1, shipped: false })).toBe(true);
    // A food mission still counts every food, sub-kind or not.
    const food: Mission = { ...m, target: "food", have: 0 };
    expect(advanceMission(food, withSubs, { out: dish.id, uniqueFind: false, mult: 1, shipped: false })).toBe(true);
  });

  it("advances by kind", () => {
    const mk = (kind: Mission["kind"], target: string | null, need = 1): Mission =>
      ({ id: 1, kind, target, need, have: 0, reward: 100, helper: null, dealtAt: 0, turns: null });
    const out = everything.recipes[0].out;
    const kind = everything.items.get(out)!.kind;
    expect(advanceMission(mk("make", out), everything, { out, uniqueFind: false, mult: 1, shipped: false })).toBe(true);
    expect(advanceMission(mk("make", "other"), everything, { out, uniqueFind: false, mult: 1, shipped: false })).toBe(false);
    expect(advanceMission(mk("kind", kind, 2), everything, { out, uniqueFind: false, mult: 1, shipped: false })).toBe(true);
    const finished = [...everything.terminal].find((x) => ["object", "food", "tool"].includes(everything.items.get(x)?.kind ?? ""))!;
    const natural = [...everything.terminal].find((x) => ["cosmic", "living"].includes(everything.items.get(x)?.kind ?? ""));
    expect(advanceMission(mk("ship", null, 2), everything, { out: finished, uniqueFind: false, mult: 1, shipped: true })).toBe(true);
    if (natural) {
      expect(advanceMission(mk("ship", null, 2), everything, { out: natural, uniqueFind: false, mult: 1, shipped: true })).toBe(false);
    }
    expect(advanceMission(mk("chain", null), everything, { out, uniqueFind: false, mult: 1, shipped: false })).toBe(false);
    expect(advanceMission(mk("chain", null), everything, { out, uniqueFind: false, mult: 2, shipped: false })).toBe(true);
    expect(advanceMission(mk("fresh", null, 3), everything, { out, uniqueFind: true, mult: 1, shipped: false })).toBe(true);
  });

  it("costs a life when a mission runs out of turns, and ends the run on the last", () => {
    const s = fresh(11);
    expect(s.lives).toBe(3);
    const m = s.missions![0];
    s.lives = 1;
    s.moves = m.dealtAt + (m.turns ?? 0);
    // Any organic move runs afterMove: place a tray tile on an empty cell.
    const slot = s.tray.findIndex((t) => t != null);
    const cell = s.board.findIndex((v) => v == null);
    const res = reduce(s, everything, { type: "place", slot, cell });
    expect(res.events.some((e) => e.type === "mission-failed")).toBe(true);
    expect(res.state.lives).toBe(0);
    expect(res.state.over).toBe(true);
  });

  it("gives a life back on level up, up to three", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const s = fresh(seed);
      const m = s.missions!.find((x) => x.kind === "make");
      const r = m && everything.recipes.find((x) => x.out === m.target && x.all.length === 2);
      if (!m || !r) continue;
      s.board.fill(null);
      s.crumb.fill(null);
      s.board[0] = r.all[0];
      s.tray = [r.all[1], null, null];
      s.levelProgress = MISSIONS_PER_LEVEL - 1;
      s.lives = 2;
      const res = reduce(s, everything, { type: "place", slot: 0, cell: 1 });
      if (!res.events.some((e) => e.type === "mission-done")) continue;
      expect(res.state.lives).toBe(3);
      return;
    }
    throw new Error("no seed with a 2-part make mission");
  });

  it("pays out, replaces the card and levels up every few missions", () => {
    // Find a seed whose missions include a make target we can set up.
    for (let seed = 1; seed <= 200; seed++) {
      let s = fresh(seed);
      const m = s.missions!.find((x) => x.kind === "make");
      if (!m) continue;
      const r = everything.recipes.find((x) => x.out === m.target && x.all.length === 2);
      if (!r) continue;
      s.board.fill(null);
      s.crumb.fill(null);
      s.board[0] = r.all[0];
      s.tray = [r.all[1], null, null];
      s.levelProgress = MISSIONS_PER_LEVEL - 1;
      const before = { score: s.score, chapter: s.chapter, id: m.id };
      const res = reduce(s, everything, { type: "place", slot: 0, cell: 1 });
      if (!res.events.some((e) => e.type === "mission-done")) continue;
      s = res.state;
      expect(s.missionsDone).toBe(1);
      expect(s.missions).toHaveLength(MISSION_SLOTS);
      expect(s.missions!.some((x) => x.id === before.id)).toBe(false);
      expect(s.score).toBeGreaterThanOrEqual(before.score + m.reward);
      expect(s.chapter).toBe(before.chapter + 1);
      expect(s.levelProgress).toBe(0);
      return;
    }
    throw new Error("no seed with a 2-part make mission");
  });

  it("a returning player's make missions still come from this run's reach (T-0466)", () => {
    const base = new Set(everything.base);
    const all = [...everything.outputs];
    for (let seed = 1; seed <= 40; seed++) {
      const s = fresh(seed, { lifetimeKnown: all });
      const ok = new Set([...base, ...s.board.filter((x): x is string => x != null)]);
      for (const m of s.missions!) {
        if (m.kind !== "make") continue;
        const makeable = everything.recipes.some((r) => r.out === m.target && r.all.every((x) => ok.has(x)));
        expect(makeable).toBe(true);
      }
    }
  });

  it("an ordinary level up gives a life back and offers no reward (T-0742)", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const s = fresh(seed);
      const m = s.missions!.find((x) => x.kind === "make");
      const r = m && everything.recipes.find((x) => x.out === m.target && x.all.length === 2);
      if (!m || !r) continue;
      s.board.fill(null);
      s.crumb.fill(null);
      s.board[0] = r.all[0];
      s.tray = [r.all[1], null, null];
      s.levelProgress = MISSIONS_PER_LEVEL - 1;
      s.lives = 1;
      const res = reduce(s, everything, { type: "place", slot: 0, cell: 1 });
      if (!res.events.some((e) => e.type === "chapter-up")) continue;
      expect(res.state.chapter).toBe(1);
      expect(res.state.lives).toBe(2);
      expect(res.state.levelReward ?? null).toBeNull();
      return;
    }
    throw new Error("no seed with a 2-part make mission");
  });

  it("leaving a challenge level offers a choice of rewards, more of the scarcest helper first (T-0720, T-0742)", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const s = fresh(seed);
      const m = s.missions!.find((x) => x.kind === "make");
      const r = m && everything.recipes.find((x) => x.out === m.target && x.all.length === 2);
      if (!m || !r) continue;
      s.board.fill(null);
      s.crumb.fill(null);
      s.board[0] = r.all[0];
      s.tray = [r.all[1], null, null];
      s.levelProgress = MISSIONS_PER_LEVEL - 1;
      s.chapter = CHALLENGE_EVERY - 1;
      // Everything full except hints (0) and swaps (2).
      Object.assign(s, { mv: HELPER_CAP, clears: HELPER_CAP, shore: HELPER_CAP, pluck: HELPER_CAP, pulls: HELPER_CAP, hints: 0, swaps: 2 });
      m.helper = null;
      const res = reduce(s, everything, { type: "place", slot: 0, cell: 1 });
      const up = res.events.find((e) => e.type === "chapter-up");
      if (!up || up.type !== "chapter-up") continue;
      // Nothing granted until the player picks.
      expect(res.state.hints).toBe(0);
      const offer = res.state.levelReward!;
      expect(offer.length).toBe(3);
      expect(offer[0]).toEqual({ kind: "helpers", helper: "hint", n: 4 });
      expect(new Set(offer.map((o) => JSON.stringify(o))).size).toBe(3);
      // Swaps sit at 2, so a swap reward gives only three (capped at 5).
      for (const o of offer) if (o.kind === "helpers" && o.helper === "swap") expect(o.n).toBe(HELPER_CAP - 2);
      const picked = reduce(res.state, everything, { type: "pick-reward", index: 0 });
      expect(picked.state.hints).toBe(4);
      expect(picked.state.levelReward).toBeNull();
      expect(picked.events).toEqual([{ type: "reward", reward: offer[0] }]);
      // Out of range does nothing.
      expect(reduce(picked.state, everything, { type: "pick-reward", index: 0 }).state).toBe(picked.state);
      return;
    }
    throw new Error("no seed with a 2-part make mission");
  });

  it("each level-up reward does what it says (T-0720)", () => {
    const base = fresh(5);
    base.chapter = 3;
    base.lives = 1;
    const time = reduce({ ...base, levelReward: [{ kind: "time", turns: 10 }] }, everything, { type: "pick-reward", index: 0 }).state;
    base.missions!.forEach((m, i) => expect(time.missions![i].turns).toBe((m.turns ?? 0) + 10));
    const pts = reduce({ ...base, levelReward: [{ kind: "points", points: 300 }] }, everything, { type: "pick-reward", index: 0 }).state;
    expect(pts.score).toBe(base.score + 300);
    expect(pts.scoreBy?.levels).toBe((base.scoreBy?.levels ?? 0) + 300);
    const life = reduce({ ...base, levelReward: [{ kind: "life" }] }, everything, { type: "pick-reward", index: 0 }).state;
    expect(life.lives).toBe(3);
  });

  it("a reward left unpicked is taken as its first option at the next reward (T-0720)", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const s = fresh(seed);
      const m = s.missions!.find((x) => x.kind === "make");
      const r = m && everything.recipes.find((x) => x.out === m.target && x.all.length === 2);
      if (!m || !r) continue;
      s.board.fill(null);
      s.crumb.fill(null);
      s.board[0] = r.all[0];
      s.tray = [r.all[1], null, null];
      s.levelProgress = MISSIONS_PER_LEVEL - 1;
      s.chapter = CHALLENGE_EVERY - 1;
      s.levelReward = [{ kind: "points", points: 777 }];
      const res = reduce(s, everything, { type: "place", slot: 0, cell: 1 });
      if (!res.events.some((e) => e.type === "chapter-up")) continue;
      expect(res.events).toContainEqual({ type: "reward", reward: { kind: "points", points: 777 } });
      expect(res.state.levelReward?.length).toBe(3);
      return;
    }
    throw new Error("no seed with a 2-part make mission");
  });

  it("missions escalate with the level (T-0721)", () => {
    const at = (level: number) => {
      const out: Mission[] = [];
      for (let seed = 1; seed <= 300; seed++) {
        const s = fresh(seed);
        const m = drawMission({
          bundle: everything, rng: s.rng, found: s.found, lifetimeKnown: [], board: s.board, hold: s.hold,
          moves: 0, active: [], nextId: 1, deadlines: true, level, reach: reachFrom(everything, runHave(s, everything)),
        });
        if (m) out.push(m);
      }
      return out;
    };
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
    const l0 = at(0);
    const l10 = at(10);
    const count = (ms: Mission[]) => ms.filter((m) => m.kind !== "make");
    // Level 1 is the old deal: count missions need 2 (fresh 3).
    for (const m of count(l0)) expect(m.need).toBe(m.kind === "fresh" ? 3 : 2);
    for (const m of count(l10)) expect(m.need).toBe(m.kind === "fresh" ? 5 : 4);
    expect(avg(l10.map((m) => m.reward))).toBeGreaterThan(avg(l0.map((m) => m.reward)) * 1.8);
    // Turns per thing needed tighten on count missions. Make cards get more
    // turns as they get deeper (T-0839), so they're left out.
    const perNeed = (ms: Mission[]) => avg(count(ms).map((m) => (m.turns ?? 0) / m.need));
    expect(perNeed(l10)).toBeLessThan(perNeed(l0));
    for (const m of l10) expect(m.reward % 10).toBe(0);
  });

  it("a mission streak pays a growing bonus and a miss resets it (T-0722)", () => {
    expect(streakBonus(200, 0)).toBe(0);
    expect(streakBonus(200, 3)).toBe(60);
    expect(streakBonus(200, 50)).toBe(200);
    for (let seed = 1; seed <= 200; seed++) {
      const s = fresh(seed);
      const i = s.missions!.findIndex((x) => x.kind === "make");
      const m = s.missions![i];
      const r = m && everything.recipes.find((x) => x.out === m.target && x.all.length === 2);
      if (!m || !r) continue;
      s.board.fill(null);
      s.crumb.fill(null);
      s.board[0] = r.all[0];
      s.tray = [r.all[1], null, null];
      s.missionStreak = 4;
      const before = s.score;
      const res = reduce(s, everything, { type: "place", slot: 0, cell: 1 });
      const done = res.events.find((e) => e.type === "mission-done");
      if (!done || done.type !== "mission-done") continue;
      expect(done.streak).toBe(5);
      expect(done.bonus).toBe(streakBonus(m.reward, 4));
      expect(res.state.missionStreak).toBe(5);
      expect(res.state.scoreBy?.streaks).toBe(done.bonus);
      expect(res.state.score).toBeGreaterThan(before + m.reward);
      // Run the clock out on a mission: the streak resets.
      const t = res.state;
      const late = t.missions!.find((x) => x.turns != null)!;
      t.moves = late.dealtAt + late.turns! - 1;
      t.tray = [r.all[0], null, null];
      const empty = t.board.findIndex((x) => x == null);
      const miss = reduce(t, everything, { type: "place", slot: 0, cell: empty });
      if (!miss.events.some((e) => e.type === "mission-failed")) continue;
      expect(miss.state.missionStreak).toBe(0);
      return;
    }
    throw new Error("no seed with a finishable mission");
  });

  it("a head start begins at the level, with its hold, helpers and missions (T-0723)", () => {
    expect(startLevels(1)).toEqual([1]);
    expect(startLevels(12)).toEqual([1, 5, 10]);
    const base = fresh(7);
    const s = fresh(7, { startLevel: 10 });
    expect(s.chapter).toBe(9);
    expect(s.startLevel).toBe(10);
    expect(s.hold.length).toBe(holdCapacity(9));
    expect(s.hints).toBe(Math.max(base.hints, Math.min(HELPER_CAP, base.hints + 2)));
    // Level 10 is a challenge level: it opens with its challenge (T-0724).
    expect(s.missions).toHaveLength(1);
    expect(s.missions![0].challenge).toBe(true);
    // Ignored outside endless missions games, and level 1 is a normal game.
    expect(fresh(7, { startLevel: 10, daily: "2026-12-09" }).chapter).toBe(0);
    expect(fresh(7, { startLevel: 1 })).toEqual(base);
  });

  it("every fifth level is a challenge: one bigger card, beaten for the level (T-0724)", () => {
    expect([4, 9, 14].every(isChallengeLevel)).toBe(true);
    expect([0, 3, 5].some(isChallengeLevel)).toBe(false);
    const stage = { a: 0, b: 0, c: 0, d: 0 };
    for (let seed = 1; seed <= 300; seed++) {
      const s = fresh(seed);
      const m = s.missions!.find((x) => x.kind === "make");
      const r = m && everything.recipes.find((x) => x.out === m.target && x.all.length === 2);
      if (!m || !r) continue;
      s.chapter = 3;
      s.board.fill(null);
      s.crumb.fill(null);
      s.board[0] = r.all[0];
      s.tray = [r.all[1], null, null];
      s.levelProgress = MISSIONS_PER_LEVEL - 1;
      const res = reduce(s, everything, { type: "place", slot: 0, cell: 1 });
      const start = res.events.find((e) => e.type === "challenge");
      if (!start || start.type !== "challenge") { stage.a++; continue; }
      const t = res.state;
      expect(t.chapter).toBe(4);
      expect(t.missions).toHaveLength(1);
      const c = t.missions![0];
      expect(c.challenge).toBe(true);
      expect(c.kind).not.toBe("make");
      expect(c.need).toBeGreaterThanOrEqual(c.kind === "fresh" ? 5 : 4);
      expect(c.reward).toBeGreaterThanOrEqual(4 * 200);
      expect(start.mission).toEqual(c);
      // Beat it: the next level, with three fresh cards and a reward choice.
      const won = { ...t, levelReward: null, missions: [{ ...c, have: c.need - 1 }] };
      const fake = everything.recipes.find((x) =>
        c.kind === "fresh" ? !won.found.includes(x.out) && x.all.length === 2 :
        c.kind === "kind" ? everything.items.get(x.out)?.kind === c.target && x.all.length === 2 :
        false,
      );
      if (!fake) { stage.b++; continue; }
      won.board = won.board.map(() => null);
      won.crumb = won.crumb.map(() => null);
      won.board[0] = fake.all[0];
      won.tray = [fake.all[1], null, null];
      won.found = won.found.filter((x) => x !== fake.out);
      let after = reduce(won, everything, { type: "place", slot: 0, cell: 1 });
      // Ingredients that make more than one thing ask which: take one that counts.
      if (after.state.choosing) {
        const at = after.state.choosing.options.findIndex((o) =>
          c.kind === "fresh" ? !after.state.found.includes(o.out) : everything.items.get(o.out)?.kind === c.target,
        );
        after = reduce(after.state, everything, { type: "choose", outputIndex: Math.max(0, at) });
      }
      const done = after.events.find((e) => e.type === "mission-done");
      if (!done || done.type !== "mission-done" || !done.mission.challenge) { stage.c++; continue; }
      expect(after.state.chapter).toBe(5);
      expect(after.state.missions).toHaveLength(MISSION_SLOTS);
      expect(after.state.missions!.some((x) => x.challenge)).toBe(false);
      expect(after.state.levelReward?.length).toBe(3);
      // Miss it instead: a life, and back to three cards at the same level.
      const late = { ...t, levelReward: null, moves: c.dealtAt + c.turns! - 1, lives: 3 };
      late.tray = [r.all[0], null, null];
      const miss = reduce(late, everything, { type: "place", slot: 0, cell: late.board.findIndex((x) => x == null) });
      const failed = miss.events.find((e) => e.type === "mission-failed");
      if (!failed) { stage.d++; continue; }
      expect(miss.state.lives).toBe(2);
      expect(miss.state.chapter).toBe(4);
      expect(miss.state.missions).toHaveLength(MISSION_SLOTS);
      expect(miss.state.missions!.some((x) => x.challenge)).toBe(false);
      return;
    }
    throw new Error("no seed reached a challenge " + JSON.stringify(stage));
  });

  it("a redraw trades a mission card for a new one, endless only (T-0725)", () => {
    const s = fresh(9);
    expect(s.redraws).toBe(1);
    expect(fresh(9, { daily: "2026-12-09" }).redraws ?? 0).toBe(0);
    s.moves = 7;
    const old = s.missions![1];
    const res = reduce(s, everything, { type: "redraw-mission", index: 1 });
    const next = res.state.missions![1];
    expect(next.id).not.toBe(old.id);
    expect(next.dealtAt).toBe(7);
    expect(res.state.redraws).toBe(0);
    expect(res.state.moves).toBe(7);
    expect(res.events).toEqual([{ type: "redraw", old, next }]);
    // The others stay; no charge, no redraw.
    expect(res.state.missions![0]).toEqual(s.missions![0]);
    expect(reduce(res.state, everything, { type: "redraw-mission", index: 0 }).state).toBe(res.state);
    // A challenge can't be redrawn.
    const ch = { ...s, redraws: 2, missions: [{ ...old, challenge: true as const }] };
    expect(reduce(ch, everything, { type: "redraw-mission", index: 0 }).state).toBe(ch);
    // A head start brings one more per five levels skipped.
    expect(fresh(9, { startLevel: 10 }).redraws).toBe(3);
  });

  it("a head start's level is read for play since T-0839 (was recorded only, T-0723)", () => {
    // Stripping it changes the game: missions draw on the collection and
    // pay counts levels climbed (T-0839). A game from level 1 never has it.
    expect(fresh(11).startLevel).toBeUndefined();
    const collection = [...everything.outputs].sort().filter((_, i) => i % 3 === 0);
    const a = fresh(11, { startLevel: 25, lifetimeKnown: collection });
    const b: GameState = { ...a };
    delete b.startLevel;
    const draw = (s: GameState, startLevel: number | undefined) =>
      drawMission({ bundle: everything, rng: { ...s.rng }, found: s.found, lifetimeKnown: s.lifetimeKnown, board: s.board, hold: s.hold, moves: 0, active: [], nextId: 9, deadlines: true, level: s.chapter, reach: reachFrom(everything, runHave({ ...s, startLevel }, everything)) });
    let differs = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const s = fresh(seed, { startLevel: 25, lifetimeKnown: collection });
      if (JSON.stringify(draw(s, 25)) !== JSON.stringify(draw(s, undefined))) differs++;
    }
    expect(differs).toBeGreaterThan(0);
    expect(b.startLevel).toBeUndefined();
  });

  it("wipe keeps the level and mission progress (T-0564)", () => {
    let s = fresh(3);
    s.chapter = 3;
    s.levelProgress = 1;
    s.hints = 1;
    s = reduce(s, everything, { type: "wipe-board" }).state;
    expect(s.chapter).toBe(3);
    expect(s.levelProgress).toBe(1);
    expect(s.hints).toBe(0);
  });
});

describe("early-game variety (T-0615)", () => {
  const kindOf = (id: string) => everything.items.get(id)?.kind ?? "";
  const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);

  it("a fresh endless board holds every ingredient of one ordinary recipe, placed apart", () => {
    let withRecipe = 0;
    for (const seed of SEEDS) {
      const s = fresh(seed);
      const on = new Set(s.board.filter((x): x is string => !!x));
      const hit = everything.recipes.some(
        (r) => r.all.length >= 2 && !ROOT_KINDS.has(kindOf(r.out)) && r.all.every((x) => on.has(x)),
      );
      if (hit) withRecipe++;
      // Nothing on the starting board combines on its own.
      expect(s.over).toBe(false);
    }
    expect(withRecipe / SEEDS.length).toBeGreaterThan(0.9);
  });

  it("the first missions are mostly not about elements or stars", () => {
    let root = 0;
    let all = 0;
    for (const seed of SEEDS) {
      for (const m of fresh(seed).missions ?? []) {
        const k = m.kind === "make" && m.target ? kindOf(m.target) : m.kind === "kind" ? m.target ?? "" : m.kind;
        all++;
        if (ROOT_KINDS.has(k)) root++;
      }
    }
    expect(all).toBe(SEEDS.length * MISSION_SLOTS);
    expect(root / all).toBeLessThan(0.35);
  });

  it("the starting board is less than half elements and stars", () => {
    let root = 0;
    let all = 0;
    for (const seed of SEEDS) {
      for (const x of fresh(seed).board) {
        if (!x) continue;
        all++;
        if (ROOT_KINDS.has(kindOf(x))) root++;
      }
    }
    expect(root / all).toBeLessThan(0.5);
  });

  it("the daily's starting board is untouched by it (no starting recipe)", () => {
    const a = newGame("everything", everything, { mode: "daily", daily: "2026-12-11", size: 6, seed: 7 }).state;
    const b = newGame("everything", everything, { mode: "daily", daily: "2026-12-11", size: 6, seed: 7 }).state;
    expect(a.board).toEqual(b.board);
    expect(a.board.filter(Boolean).length).toBeGreaterThan(0);
  });
});

describe("finished things follow sub-kinds (T-0839)", () => {
  it("counts made things to use, not produce, ingredients or body parts", async () => {
    const { isFinishedThing } = await import("../missions");
    const { r, tinyBundle } = await import("./tiny-bundle");
    const kinds: Record<string, string> = {
      toy: "object/toy", dish: "food/dish", apple: "food/produce", flour: "food/ingredient",
      gear: "part/component", heart: "part/body-part", bread: "food", lamp: "object",
    };
    const outs = Object.keys(kinds);
    const b = tinyBundle([...outs.map((o) => r("a+b", o)), r("lamp+a", "lampshade")], ["a", "b"], kinds);
    expect(isFinishedThing(b, "toy")).toBe(true);
    expect(isFinishedThing(b, "dish")).toBe(true);
    expect(isFinishedThing(b, "apple")).toBe(false);
    expect(isFinishedThing(b, "flour")).toBe(false);
    expect(isFinishedThing(b, "gear")).toBe(true);
    expect(isFinishedThing(b, "heart")).toBe(false);
    // No sub-kind: the old kind list.
    expect(isFinishedThing(b, "bread")).toBe(true);
    // Not terminal: something uses it.
    expect(isFinishedThing(b, "lamp")).toBe(false);
  });
});

describe("make targets by depth (T-0839)", () => {
  it("widens the depth window with the level", async () => {
    const { depthWindow } = await import("../missions");
    expect(depthWindow(0)).toEqual({ min: 1, max: 1, lean: 1 });
    expect(depthWindow(3)).toEqual({ min: 1, max: 2, lean: 1 });
    expect(depthWindow(5)).toEqual({ min: 1, max: 2, lean: 2 });
    expect(depthWindow(9)).toEqual({ min: 2, max: 3, lean: 2 });
    expect(depthWindow(19)).toEqual({ min: 2, max: 3, lean: 2 });
    expect(depthWindow(29)).toEqual({ min: 2, max: 3, lean: 3 });
    expect(depthWindow(39)).toEqual({ min: 3, max: 4, lean: 3 });
  });

  it("keeps escalating counts and turns past level 10", async () => {
    const { extraNeed, turnsScale } = await import("../missions");
    expect(extraNeed(20)).toBe(4);
    expect(extraNeed(40)).toBe(4);
    expect(turnsScale(11)).toBeCloseTo(0.725);
    expect(turnsScale(12)).toBeCloseTo(0.7);
    expect(turnsScale(30)).toBeCloseTo(0.7);
  });

  it("deals make targets inside the level's window, with turns for the whole path", async () => {
    // Level 12's window is 2-3 (depthWindow).
    const { drawMission, missionTurns, turnsScale, MISSION_MAKE_REWARD } = await import("../missions");
    const { reachFrom } = await import("@made-of/core/combine/engine/reach");
    const { makeRng } = await import("@made-of/core/combine/engine/rng");
    const { deepBundle } = await import("./tiny-bundle");
    const b = deepBundle(6, 4);
    const reach = reachFrom(b, new Set(b.base));
    const view = (level: number, seed: number) => ({
      bundle: b, rng: makeRng(seed), found: [], lifetimeKnown: [], board: [], hold: [], moves: 0, active: [], nextId: 1,
      deadlines: true, level, reach,
    });
    for (let seed = 1; seed <= 60; seed++) {
      const low = drawMission(view(0, seed));
      if (low?.kind === "make") expect(reach.depth(low.target!)).toBe(1);
      const high = drawMission(view(12, seed));
      if (high?.kind === "make") {
        const d = reach.depth(high.target!);
        expect(d).toBeGreaterThanOrEqual(2);
        expect(high.depth).toBe(d);
        expect(high.turns).toBe(Math.round(missionTurns("make", 2) * d * turnsScale(12)));
        // The reward still follows the tier and the target's own recipe size.
        expect(high.reward % 10).toBe(0);
        expect(high.reward).toBeGreaterThanOrEqual(Math.round(MISSION_MAKE_REWARD * 2 * 2));
      }
    }
  });

  it("widens the window rather than deal nothing", async () => {
    const { drawMission } = await import("../missions");
    const { reachFrom } = await import("@made-of/core/combine/engine/reach");
    const { makeRng } = await import("@made-of/core/combine/engine/rng");
    const { deepBundle } = await import("./tiny-bundle");
    // Chains only 2 deep: a level-20 window (3-4) has nothing in it.
    const b = deepBundle(6, 2);
    const reach = reachFrom(b, new Set(b.base));
    for (let seed = 1; seed <= 20; seed++) {
      const m = drawMission({ bundle: b, rng: makeRng(seed), found: [], lifetimeKnown: [], board: [], hold: [], moves: 0, active: [], nextId: 1, deadlines: true, level: 20, reach });
      expect(m).not.toBeNull();
    }
  });
});

describe("level focus (T-0839)", () => {
  const load = async () => {
    const m = await import("../missions");
    const { reachFrom } = await import("@made-of/core/combine/engine/reach");
    const { makeRng } = await import("@made-of/core/combine/engine/rng");
    const t = await import("./tiny-bundle");
    return { ...m, reachFrom, makeRng, ...t };
  };

  it("picks a code with at least FOCUS_MIN_OUTPUTS outputs in the level's window", async () => {
    const { pickFocus, reachFrom, makeRng, twoKindBundle, tinyBundle, r } = await load();
    const b = twoKindBundle(4);
    const reach = reachFrom(b, new Set(b.base));
    for (let seed = 1; seed <= 30; seed++) expect(["metal", "dish"]).toContain(pickFocus({ bundle: b, rng: makeRng(seed), reach, level: 0, recent: [] }));
    // Only two dishes: nothing qualifies.
    const thin = tinyBundle([r("a+b", "x"), r("a+c", "y")], ["a", "b", "c"], { x: "food/dish", y: "food/dish" });
    expect(pickFocus({ bundle: thin, rng: makeRng(1), reach: reachFrom(thin, new Set(thin.base)), level: 0, recent: [] })).toBeNull();
  });

  it("never picks a root kind (stars, elements)", async () => {
    const { pickFocus, reachFrom, makeRng, tinyBundle, r } = await load();
    const b = tinyBundle([r("a+b", "x"), r("a+c", "y"), r("b+c", "z")], ["a", "b", "c"], { x: "cosmic", y: "cosmic", z: "cosmic" });
    expect(pickFocus({ bundle: b, rng: makeRng(1), reach: reachFrom(b, new Set(b.base)), level: 0, recent: [] })).toBeNull();
  });

  it("uses the top-level kind for items with no sub-kind", async () => {
    const { pickFocus, reachFrom, makeRng, tinyBundle, r } = await load();
    const b = tinyBundle([r("a+b", "x"), r("a+c", "y"), r("b+c", "z")], ["a", "b", "c"], { x: "tool", y: "tool", z: "tool" });
    expect(pickFocus({ bundle: b, rng: makeRng(3), reach: reachFrom(b, new Set(b.base)), level: 0, recent: [] })).toBe("tool");
  });

  it("rarely repeats a recent focus", async () => {
    const { pickFocus, reachFrom, makeRng, twoKindBundle } = await load();
    const b = twoKindBundle(4);
    const reach = reachFrom(b, new Set(b.base));
    let fresh = 0;
    let recent = 0;
    for (let seed = 1; seed <= 200; seed++) {
      if (pickFocus({ bundle: b, rng: makeRng(seed), reach, level: 0, recent: [] }) === "metal") fresh++;
      if (pickFocus({ bundle: b, rng: makeRng(seed), reach, level: 0, recent: ["metal"] }) === "metal") recent++;
    }
    expect(recent).toBeLessThan(fresh / 2);
  });

  it("never puts all three cards in the focus, and leans to it", async () => {
    const { drawMission, isOfKind, reachFrom, makeRng, twoKindBundle, MISSION_SLOTS, FOCUS_MAX_CARDS } = await load();
    const b = twoKindBundle(8);
    const reach = reachFrom(b, new Set(b.base));
    let inFocus = 0;
    let makes = 0;
    for (let seed = 1; seed <= 50; seed++) {
      const rng = makeRng(seed);
      const active: Mission[] = [];
      for (let n = 0; n < 30; n++) {
        const m = drawMission({ bundle: b, rng, found: [], lifetimeKnown: [], board: [], hold: [], moves: 0, active, nextId: n, deadlines: false, level: 0, reach, focus: "dish" });
        if (!m) continue;
        if (m.kind === "make") {
          makes++;
          if (isOfKind(b, m.target!, "dish")) inFocus++;
        }
        active.push(m);
        if (active.length > MISSION_SLOTS) active.shift();
        const shown = active.filter((x) => (x.kind === "make" && isOfKind(b, x.target!, "dish")) || (x.kind === "kind" && x.target === "dish"));
        expect(shown.length).toBeLessThanOrEqual(FOCUS_MAX_CARDS);
      }
    }
    // Even split would be half; the focus pulls it higher. Every draw here
    // stays on show, so the two-card cap binds and the share tops out near 2/3.
    expect(inFocus / makes).toBeGreaterThan(0.55);
  });

  it("pulls kind missions to the focus only when enough of it can be made now", async () => {
    const { drawMission, reachFrom, makeRng, tinyBundle, r } = await load();
    // Two dishes can be made now, four metals.
    const b = tinyBundle(
      [r("a+b", "x"), r("a+c", "y"), r("b+c", "m1"), r("b+d", "m2"), r("c+d", "m3"), r("a+d", "m4")],
      ["a", "b", "c", "d"],
      { x: "food/dish", y: "food/dish", m1: "metal", m2: "metal", m3: "metal", m4: "metal" },
    );
    const reach = reachFrom(b, new Set(b.base));
    let dish = 0;
    let kinds = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const m = drawMission({ bundle: b, rng: makeRng(seed), found: [], lifetimeKnown: [], board: [], hold: [], moves: 0, active: [], nextId: 1, deadlines: false, level: 0, reach, focus: "dish" });
      if (m?.kind !== "kind") continue;
      kinds++;
      if (m.target === "dish") dish++;
    }
    expect(kinds).toBeGreaterThan(20);
    // Three kinds qualify (food, dish, metal): unpulled, dish is about a
    // third; a ×3 pull would make it three in five.
    expect(dish / kinds).toBeLessThan(0.45);
  });

  it("deals a card outside the focus when two focus cards are on show (review focus 5: redraw)", async () => {
    const { drawMission, isOfKind, reachFrom, makeRng, twoKindBundle } = await load();
    const b = twoKindBundle(8);
    const reach = reachFrom(b, new Set(b.base));
    const card = (id: number, target: string): Mission => ({ id, kind: "make", target, need: 1, have: 0, reward: 100, helper: null, dealtAt: 0, turns: null });
    for (let seed = 1; seed <= 40; seed++) {
      const m = drawMission({ bundle: b, rng: makeRng(seed), found: [], lifetimeKnown: [], board: [], hold: [], moves: 0, active: [card(1, "g0"), card(2, "g1"), card(3, "m0")], nextId: 4, deadlines: false, level: 0, reach, focus: "dish" });
      if (m?.kind === "make") expect(isOfKind(b, m.target!, "dish")).toBe(false);
      if (m?.kind === "kind") expect(m.target).not.toBe("dish");
    }
  });
});

describe("review fixes (T-0839)", () => {
  const load = async () => {
    const m = await import("../missions");
    const { reachFrom } = await import("@made-of/core/combine/engine/reach");
    const { makeRng } = await import("@made-of/core/combine/engine/rng");
    const t = await import("./tiny-bundle");
    return { ...m, reachFrom, makeRng, ...t };
  };

  it("never deals a make target more than one step away on levels 1-3", async () => {
    const { drawMission, reachFrom, makeRng, tinyBundle, r } = await load();
    // x is made already; only y (two steps: a+b → x, x+c → y) is left.
    const b = tinyBundle([r("a+b", "x"), r("x+c", "y"), r("a+c", "z")], ["a", "b", "c"], { x: "tool", y: "tool", z: "tool" });
    const reach = reachFrom(b, new Set(b.base));
    for (let level = 0; level < 3; level++)
      for (let seed = 1; seed <= 40; seed++) {
        const m = drawMission({ bundle: b, rng: makeRng(seed), found: ["x", "z"], lifetimeKnown: [], board: [], hold: [], moves: 0, active: [], nextId: 1, deadlines: true, level, reach });
        if (m?.kind === "make") expect(m.depth ?? 1).toBe(1);
      }
  });

  it("picks a focus only from things still to make", async () => {
    const { pickFocus, reachFrom, makeRng, tinyBundle, r } = await load();
    const b = tinyBundle([r("a+b", "x"), r("a+c", "y"), r("b+c", "z")], ["a", "b", "c"], { x: "food/dish", y: "food/dish", z: "food/dish" });
    const reach = reachFrom(b, new Set(b.base));
    expect(pickFocus({ bundle: b, rng: makeRng(1), reach, level: 0, recent: [] })).toBe("dish");
    expect(pickFocus({ bundle: b, rng: makeRng(1), reach, level: 0, recent: [], found: ["x"] })).toBeNull();
    const card: Mission = { id: 1, kind: "make", target: "y", need: 1, have: 0, reward: 100, helper: null, dealtAt: 0, turns: null };
    expect(pickFocus({ bundle: b, rng: makeRng(1), reach, level: 0, recent: [], active: [card] })).toBeNull();
  });

  it("counts the collection for kind cards on a head start", async () => {
    const { drawMission, reachFrom, makeRng, tinyBundle, r } = await load();
    // c and d are in the collection; only they make metals.
    const b = tinyBundle(
      [r("a+b", "c"), r("a+a", "d"), r("c+d", "m1"), r("c+c", "m2"), r("d+d", "m3")],
      ["a", "b"],
      { c: "tool", d: "tool", m1: "metal", m2: "metal", m3: "metal" },
    );
    const have = new Set([...b.base, "c", "d"]);
    const reach = reachFrom(b, have);
    const metal = (collection: boolean) => {
      let n = 0;
      for (let seed = 1; seed <= 200; seed++) {
        const m = drawMission({ bundle: b, rng: makeRng(seed), found: [], lifetimeKnown: ["c", "d"], board: [], hold: [], moves: 0, active: [], nextId: 1, deadlines: false, level: 5, reach, collection });
        if (m?.kind === "kind" && m.target === "metal") n++;
      }
      return n;
    };
    expect(metal(false)).toBe(0);
    expect(metal(true)).toBeGreaterThan(0);
  });
});

describe("level focus in a game (T-0839)", () => {
  it("runs on a bundle with no sub-kinds, with a top-level focus or none (review focus 1)", () => {
    const kinds = new Set([...everything.items.values()].map((it) => it.kind));
    let s = fresh(11);
    expect(s.focus === null || kinds.has(s.focus!)).toBe(true);
    for (let i = 0; i < 200 && !s.over; i++) {
      const slot = s.tray.findIndex((x) => x != null);
      const cell = s.board.findIndex((x) => x == null);
      if (slot < 0 || cell < 0) break;
      s = reduce(s, everything, { type: "place", slot, cell }).state;
      expect(s.focus === null || s.focus === undefined || kinds.has(s.focus)).toBe(true);
    }
  });

  it("has no focus on a challenge level", () => {
    const s = fresh(5, { startLevel: CHALLENGE_EVERY });
    expect(isChallengeLevel(s.chapter)).toBe(true);
    expect(s.focus ?? null).toBeNull();
  });
});

describe("the dealer feeds a deep target's path (T-0839)", () => {
  it("asks for the next makeable step, then the target", async () => {
    const { missionTargets } = await import("../missions");
    const { reachFrom } = await import("@made-of/core/combine/engine/reach");
    const { r, tinyBundle } = await import("./tiny-bundle");
    const b = tinyBundle([r("a+b", "x"), r("x+c", "y")], ["a", "b", "c"]);
    const card: Mission = { id: 1, kind: "make", target: "y", need: 1, have: 0, reward: 100, helper: null, dealtAt: 0, turns: null, depth: 2 };
    expect(missionTargets([card], reachFrom(b, new Set(["a", "b", "c"])))).toEqual(["x"]);
    expect(missionTargets([card], reachFrom(b, new Set(["a", "b", "c", "x"])))).toEqual(["y"]);
    // Without reach (older callers): the target itself, as before.
    expect(missionTargets([card])).toEqual(["y"]);
  });

  it("keeps a mid-path card through a level up and feeds its next step (review focus 4)", () => {
    // A 2-step make card: find one in a dealt game at level 4+.
    for (let seed = 1; seed <= 200; seed++) {
      const s = fresh(seed, { startLevel: 6 });
      const card = s.missions?.find((m) => m.kind === "make" && (m.depth ?? 1) >= 2);
      if (!card) continue;
      // Level up with the card still open.
      s.levelProgress = MISSIONS_PER_LEVEL;
      const slot = s.tray.findIndex((x) => x != null);
      const cell = s.board.findIndex((x) => x == null);
      const next = reduce(s, everything, { type: "place", slot, cell }).state;
      if (next.chapter === s.chapter) continue;
      if (isChallengeLevel(next.chapter)) continue;
      expect(next.missions!.some((m) => m.id === card.id)).toBe(true);
      return;
    }
    throw new Error("no 2-step make card found to test with");
  });
});

describe("head starts and fair pay (T-0839)", () => {
  const sorted = [...everything.outputs].sort();
  const collection = sorted.filter((_, i) => i % 3 === 0);

  it("deals deeper targets through the collection at a head start", () => {
    let deep = 0;
    let viaCollection = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const s = fresh(seed, { startLevel: 25, lifetimeKnown: collection });
      const reach = reachFrom(everything, runHave(s, everything));
      const runOnly = reachFrom(everything, runHave({ ...s, startLevel: undefined }, everything));
      const m = drawMission({ bundle: everything, rng: s.rng, found: s.found, lifetimeKnown: s.lifetimeKnown, board: s.board, hold: s.hold, moves: 0, active: [], nextId: 9, deadlines: true, level: s.chapter, reach });
      if (m?.kind !== "make") continue;
      if ((m.depth ?? 0) >= 3) deep++;
      if (runOnly.depth(m.target!) > (m.depth ?? 0)) viaCollection++;
    }
    expect(deep).toBeGreaterThan(0);
    expect(viaCollection).toBeGreaterThan(0);
  });

  it("starts a head start with its challenge even with no collection (review focus 2)", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const s = fresh(seed, { startLevel: 5, lifetimeKnown: [] });
      expect(s.missions!.length).toBeGreaterThan(0);
    }
  });

  it("pays by levels climbed, not the level number", async () => {
    const { levelsClimbed } = await import("../engine");
    const { rewardScale } = await import("../missions");
    expect(levelsClimbed({ chapter: 7, startLevel: undefined })).toBe(7);
    expect(levelsClimbed({ chapter: 24, startLevel: 25 })).toBe(0);
    expect(levelsClimbed({ chapter: 26, startLevel: 25 })).toBe(2);
    // Same card, same level: only the climbed count changes the pay.
    for (let seed = 1; seed <= 20; seed++) {
      const s = fresh(seed, { startLevel: 25, lifetimeKnown: collection });
      const reach = reachFrom(everything, runHave(s, everything));
      const view = (climbed: number) => ({ bundle: everything, rng: { ...s.rng }, found: s.found, lifetimeKnown: s.lifetimeKnown, board: s.board, hold: s.hold, moves: 0, active: [], nextId: 9, deadlines: true, level: 24, reach, climbed });
      const fair = drawMission(view(0))!;
      const old = drawMission(view(24))!;
      expect(fair.target).toBe(old.target);
      expect(old.reward / fair.reward).toBeCloseTo(rewardScale(24) / rewardScale(0), 1);
    }
  });

  it("pays a head start's level-up points for one level climbed", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const s = fresh(seed, { startLevel: 25, lifetimeKnown: collection });
      s.levelProgress = MISSIONS_PER_LEVEL;
      const before = s.scoreBy?.levels ?? 0;
      const slot = s.tray.findIndex((x) => x != null);
      const cell = s.board.findIndex((x) => x == null);
      if (slot < 0 || cell < 0) continue;
      const next = reduce(s, everything, { type: "place", slot, cell }).state;
      if (next.chapter !== s.chapter + 1) continue;
      expect((next.scoreBy?.levels ?? 0) - before).toBe(100);
      return;
    }
    throw new Error("no level up to test with");
  });
});
