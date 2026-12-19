/**
 * Endless missions (T-0458). Missions replace chapters as the goal of an
 * endless run: three cards are always on show, each a small concrete
 * target ("make bread", "make 2 metals", "ship 2 finished things"…).
 * Finishing one pays its reward and deals a new card in its place; every
 * `MISSIONS_PER_LEVEL` missions is a level up, which reuses the old
 * chapter-up rewards (`state.chapter` is the level).
 *
 * Pure functions over game state. Every random choice uses the run's RNG
 * so the server replay deals the same missions as the client.
 */

import { rand, type RngState } from "./rng";
import type { ThemeBundle } from "./bundle";
import type { CombineRecipe } from "../types";
import { missionTitle } from "../mission-examples";
import { REACH_CAP, type Reach } from "./reach";

export type MissionKind = "make" | "kind" | "ship" | "chain" | "fresh";

/** Helper charges a mission can pay out (rarely), by GameState field. */
export type MissionHelper = "swaps" | "hints" | "pulls" | "mv";

export interface Mission {
  /** Sequential within the run, for React keys and analytics. */
  id: number;
  kind: MissionKind;
  /** `make`: the item id to make. `kind`: the item kind code. Else null. */
  target: string | null;
  /** How many qualifying events finish it. */
  need: number;
  have: number;
  /** Score paid on completion. */
  reward: number;
  /** A helper charge paid on completion, or null. */
  helper: MissionHelper | null;
  /** `state.moves` when the card was dealt. */
  dealtAt: number;
  /** Turn budget (T-0459). Null = no deadline. */
  turns: number | null;
  /** A challenge (T-0724): the one card of a challenge level. */
  challenge?: true;
  /** `make`: makes the target takes from what the player held when it was
   *  dealt (T-0839). Absent before engine 22. */
  depth?: number;
}

export const MISSION_SLOTS = 3;
export const MISSIONS_PER_LEVEL = 3;
/** "Make a chain" means a combine that auto-chains at least this far. */
export const CHAIN_MULT = 2;
/** Chance a mission also pays a helper charge. */
export const HELPER_CHANCE = 0.25;
/** A make mission pays this per tier point per ingredient (at least two);
 *  every other mission pays `MISSION_FLAT_REWARD` (T-0716: exported for
 *  How to play). */
export const MISSION_MAKE_REWARD = 50;
export const MISSION_FLAT_REWARD = 200;
const HELPERS: MissionHelper[] = ["swaps", "hints", "pulls", "mv"];

/** Kinds that count as "finished things" for ship missions: things people
 *  make and use. Terminal cosmic or living items (the sun, birds) don't. */
const FINISHED_KINDS = new Set(["object", "food", "tool", "part", "information"]);

/** Is `id` of this kind, or of this sub-kind (T-0802)? */
export function isOfKind(bundle: ThemeBundle, id: string, kind: string | null): boolean {
  const it = bundle.items.get(id);
  return !!it && !!kind && (it.kind === kind || it.subkind === kind);
}

/** Kinds whose every sub-kind is a finished thing (T-0839). */
const FINISHED_ANY = new Set(["object", "tool", "information"]);
/** Sub-kinds of other kinds that are finished: food made to be eaten,
 *  parts built to be fitted. Not produce, ingredients or body parts. */
const FINISHED_SUBKINDS = new Set(["dish", "baking", "sweet", "drink", "component", "electronic-part"]);

/** Is `id` a finished thing: nothing uses it, and it's a made thing to use?
 *  By sub-kind where the item has one (T-0839), else by `FINISHED_KINDS`. */
export function isFinishedThing(bundle: ThemeBundle, id: string): boolean {
  if (!bundle.terminal.has(id)) return false;
  const it = bundle.items.get(id);
  if (!it) return false;
  if (it.subkind) return FINISHED_ANY.has(it.kind) || FINISHED_SUBKINDS.has(it.subkind);
  return FINISHED_KINDS.has(it.kind);
}

const TIER_POINTS: Record<string, number> = { F: 1, N: 1, M: 2, C: 3, P: 4, S: 5 };
// No "chain" missions in the deal for now: chains are rare enough that
// the sim player waited ~100 turns for one. The kind stays defined so
// saved runs and the UI still understand it.
export const KIND_WEIGHTS: Array<[MissionKind, number]> = [
  ["make", 0.55],
  ["kind", 0.15],
  ["fresh", 0.15],
  ["ship", 0.15],
];

/** What the mission deal needs from the game state. */
export interface MissionView {
  bundle: ThemeBundle;
  rng: RngState;
  found: string[];
  lifetimeKnown: string[];
  board: ReadonlyArray<string | null>;
  hold: ReadonlyArray<string | null>;
  moves: number;
  /** Missions already on show (the new one must differ). */
  active: Mission[];
  nextId: number;
  /** Give the mission a turn budget (T-0459, lives on). */
  deadlines: boolean;
  /** The run's level, 0-based (`state.chapter`): missions escalate with
   *  it (T-0721). Missing = 0. */
  level?: number;
  /** Deal a challenge (T-0724): a count mission, bigger and better paid. */
  challenge?: boolean;
  /** How far each item is from what the player holds (T-0839). */
  reach: Reach;
  /** Levels climbed this run, for pay (T-0839): the level less a head
   *  start's. Missing = `level`. */
  climbed?: number;
  /** A head start (T-0839, spec 4): the collection counts as held for the
   *  count cards, as it does for reach. */
  collection?: boolean;
  /** The level's focus, a kind or sub-kind code (T-0839). */
  focus?: string | null;
}

/* Level focus (T-0839). Each level picks a kind or sub-kind the player can
 * nearly reach; its cards lean to it, but never all of them. */
/** A focus needs at least this many outputs in the level's depth window. */
export const FOCUS_MIN_OUTPUTS = 3;
/** Kind missions on the focus are this many times as likely. */
export const FOCUS_WEIGHT = 3;
/** Share of make cards drawn from the focus first, while it has room and
 *  targets (T-0839: a ×3 weight left the focus on about one card in eight
 *  in the sim, too faint to notice). */
export const FOCUS_SHARE = 0.7;
/** At most this many cards on show are in the focus. */
export const FOCUS_MAX_CARDS = 2;
/** Weight on a focus the last two levels had. */
const RECENT_FOCUS_WEIGHT = 0.25;

/** The focus code an item counts towards: its sub-kind, else its kind. */
function focusCode(bundle: ThemeBundle, id: string): string | null {
  const it = bundle.items.get(id);
  return it ? it.subkind ?? it.kind ?? null : null;
}

/** Pick a level's focus, or null when no code has enough outputs in reach. */
export function pickFocus(v: {
  bundle: ThemeBundle;
  rng: RngState;
  reach: Reach;
  level: number;
  recent: readonly string[];
  /** Made this run, and the cards on show: the make pool leaves both out,
   *  so the focus counts only what is still to make. */
  found?: readonly string[];
  active?: readonly Mission[];
}): string | null {
  const { min, max } = depthWindow(v.level);
  const done = new Set(v.found ?? []);
  for (const m of v.active ?? []) if (m.target) done.add(m.target);
  const outs = new Map<string, number>();
  for (const out of v.bundle.outputs) {
    if (done.has(out)) continue;
    const d = v.reach.depth(out);
    if (d < min || d > max) continue;
    const code = focusCode(v.bundle, out);
    if (code) outs.set(code, (outs.get(code) ?? 0) + 1);
  }
  // Never a root kind (stars, elements): a "Cosmic" level is the early game
  // the focus is meant to move past.
  const codes = [...outs.keys()].filter((c) => outs.get(c)! >= FOCUS_MIN_OUTPUTS && !ROOT_KINDS.has(c)).sort();
  if (codes.length === 0) return null;
  const weights = codes.map((c) => (v.recent.includes(c) ? RECENT_FOCUS_WEIGHT : 1));
  return pickWeightedFrom(v.rng, codes, weights);
}

/** Is card `m` in focus `focus`? */
function inFocus(bundle: ThemeBundle, m: Mission, focus: string): boolean {
  if (m.kind === "make") return !!m.target && isOfKind(bundle, m.target, focus);
  if (m.kind === "kind") return m.target === focus;
  return false;
}

/* Challenges (T-0724). Every CHALLENGE_EVERY levels the three cards give
 * way to one challenge: a count mission (new things, things of a kind,
 * finished things) asking for more, with more turns and a far bigger
 * reward. Beating it is the level; missing it costs a life. */
export const CHALLENGE_EVERY = 5;
/** A challenge asks for this many more than the level's count missions. */
export const CHALLENGE_NEED_EXTRA = 2;
/** Its reward is this many times a mission's. */
export const CHALLENGE_REWARD = 4;
/** Its turn budget is this many times a mission's (T-0739). A mission's
 *  budget assumes three cards worked at once (missionTurns); a challenge is
 *  the only card, so it gets less: 1.6 gave about 2.5x what it took. */
export const CHALLENGE_TURNS = 0.6;
/** Tiles crumble this many turns sooner during a challenge (never under 2). */
export const CHALLENGE_CRUMBLE = 1;

/** Is level `chapter` (0-based) a challenge level? Levels 5, 10, 15… */
export function isChallengeLevel(chapter: number): boolean {
  return (chapter + 1) % CHALLENGE_EVERY === 0;
}

/* Escalation (T-0721). Each level asks a little more and pays more. */
/** Count missions (kind, ship, fresh) need one more every this many levels. */
export const ESCALATE_NEED_EVERY = 5;
/** …up to this many more than at level 1 (T-0839: was 2, reached at level 10). */
export const ESCALATE_NEED_MAX = 4;
/** Turn budgets shrink by this share a level… */
export const ESCALATE_TURNS_STEP = 0.025;
/** …down to this share of the level-1 budget (T-0839: was 0.75, reached at
 *  level 11; 0.6 left level-25 head starts finishing 30% of cards in the
 *  sim, 0.75 36%, so 0.7: still tightening to level 13). */
export const ESCALATE_TURNS_FLOOR = 0.7;
/** Rewards grow by this share a level. */
export const ESCALATE_REWARD_STEP = 0.1;

/** Head starts (T-0723): a new endless game can begin at every this many
 *  levels, up to the best level the player has reached. */
export const START_LEVEL_EVERY = 5;
/** The levels a player who has reached `best` (1-based) may start at:
 *  1, then 5, 10, 15… up to `best`. */
export function startLevels(best: number): number[] {
  const out = [1];
  for (let l = START_LEVEL_EVERY; l <= best; l += START_LEVEL_EVERY) out.push(l);
  return out;
}

/**
 * How deep a make target may be at `level` (0-based), in makes from what
 * the player holds (T-0839), and the depth it leans to. Levels 1-3 ask for
 * one make; 4-9 one or two (two from level 6); 10-39 two or three, leaning
 * to three from level 30; 40 on three or four. Tuned on the mission sim
 * (prod Everything, 19 Dec 2026): organic play finished about half its
 * depth-2 targets and a quarter of depth-3; level-25 head starts finished
 * 9% of depth-3, so three-step targets stay a minority until level 30.
 */
export function depthWindow(level: number): { min: number; max: number; lean: number } {
  const l = Math.max(0, level);
  if (l < 3) return { min: 1, max: 1, lean: 1 };
  if (l < 9) return { min: 1, max: 2, lean: l < 5 ? 1 : 2 };
  if (l < 39) return { min: 2, max: 3, lean: l < 29 ? 2 : 3 };
  return { min: 3, max: Math.min(4, REACH_CAP), lean: 3 };
}

/** Extra needed on a count mission at `level` (0-based). */
export function extraNeed(level: number): number {
  return Math.min(ESCALATE_NEED_MAX, Math.floor(Math.max(0, level) / ESCALATE_NEED_EVERY));
}
/** Share of the level-1 turn budget at `level`. */
export function turnsScale(level: number): number {
  return Math.max(ESCALATE_TURNS_FLOOR, 1 - ESCALATE_TURNS_STEP * Math.max(0, level));
}
/** Reward multiplier at `level`. */
export function rewardScale(level: number): number {
  return 1 + ESCALATE_REWARD_STEP * Math.max(0, level);
}

/** Lives an endless run starts with (T-0459). Missing a mission's turn
 *  budget costs one; a level up gives one back, up to this. */
export const START_LIVES = 3;

/** Turn budget for a mission (T-0459). Three missions run at once and a
 *  player works on one at a time, so a budget covers roughly three
 *  missions' worth of turns (sim: ~9 turns for a make, ~6 fresh, ~12
 *  kind, ~17 ship when chased). */
export function missionTurns(kind: MissionKind, parts: number): number {
  if (kind === "make") return 30 + 8 * Math.max(1, parts);
  if (kind === "fresh") return 40;
  if (kind === "ship") return 60;
  return 50;
}

/** Make targets new to the lifetime collection are this many times as
 *  likely, so returning players still see variety (T-0466). */
const LIFETIME_NEW_WEIGHT = 3;

/** Kinds at the root of the tree (T-0615). Everything traces back to the
 *  big bang, so for a new player nearly every early recipe is a star or an
 *  element. Missions and the starting board lean away from them so the
 *  early game shows a spread of kinds. */
export const ROOT_KINDS: ReadonlySet<string> = new Set(["element", "cosmic"]);
/** Weight on a root-kind starter tile. */
export const ROOT_KIND_WEIGHT = 0.3;
/** Weight on a root-kind make target or kind mission. */
const ROOT_MISSION_WEIGHT = 0.1;
/** Weight on a kind another mission on show already targets. */
const ACTIVE_KIND_WEIGHT = 0.3;
/** Weight on a kind made at least `MADE_KIND_MANY` times this run. */
const MADE_KIND_WEIGHT = 0.6;
const MADE_KIND_MANY = 2;

/** How much a mission about `kind` should be wanted right now (T-0615). */
function kindVariety(kind: string, activeKinds: ReadonlySet<string>, madeByKind: ReadonlyMap<string, number>): number {
  let w = 1;
  if (ROOT_KINDS.has(kind)) w *= ROOT_MISSION_WEIGHT;
  if (activeKinds.has(kind)) w *= ACTIVE_KIND_WEIGHT;
  if ((madeByKind.get(kind) ?? 0) >= MADE_KIND_MANY) w *= MADE_KIND_WEIGHT;
  return w;
}

function pickWeightedFrom<T>(rng: RngState, xs: T[], weights: number[]): T {
  let r = rand(rng) * weights.reduce((a, w) => a + w, 0);
  for (let i = 0; i < xs.length; i++) {
    r -= weights[i];
    if (r <= 0) return xs[i];
  }
  return xs[xs.length - 1];
}

/** Recipes the player could finish from this run alone: raw ingredients,
 *  anything made this run, or anything in play. Not the lifetime
 *  collection (T-0466): counting it handed returning players deep
 *  targets from turn 1, so runs got harder as the collection grew. */
function makeableRecipes(v: MissionView): CombineRecipe[] {
  const ok = new Set<string>(v.bundle.base);
  for (const id of v.found) ok.add(id);
  if (v.collection) for (const id of v.lifetimeKnown) ok.add(id);
  for (const x of v.board) if (x) ok.add(x);
  for (const x of v.hold) if (x) ok.add(x);
  return v.bundle.recipes.filter((r) => r.all.every((x) => ok.has(x)));
}

function tierOf(bundle: ThemeBundle, id: string): number {
  return TIER_POINTS[bundle.items.get(id)?.tier ?? "M"] ?? 2;
}

function pickFrom<T>(rng: RngState, xs: T[]): T {
  return xs[Math.floor(rand(rng) * xs.length)];
}

/** Deal one new mission. Returns null only when nothing at all fits. */
export function drawMission(v: MissionView): Mission | null {
  const { bundle, rng } = v;
  const recipes = makeableRecipes(v);
  const found = new Set(v.found);
  const lifetime = new Set(v.lifetimeKnown);
  const activeTargets = new Set(v.active.map((m) => m.target).filter((t): t is string => t != null));
  const activeKinds = new Set(v.active.filter((m) => m.kind !== "make").map((m) => m.kind));
  // The item kinds already on show (a make's target kind, a kind
  // mission's kind) and made this run, for variety (T-0615).
  const kindOfItem = (id: string) => bundle.items.get(id)?.kind ?? "";
  // Sub-kinds (T-0802) count as kinds too, alongside their parent kind.
  // Bundles without sub-kinds never reach these, so their runs deal as before.
  const subkindOfItem = (id: string) => bundle.items.get(id)?.subkind;
  const parentOf = new Map<string, string>();
  for (const it of bundle.items.values()) if (it.subkind) parentOf.set(it.subkind, it.kind);
  const shownKinds = new Set<string>();
  for (const m of v.active) {
    if (m.kind === "make" && m.target) {
      shownKinds.add(kindOfItem(m.target));
      const sub = subkindOfItem(m.target);
      if (sub) shownKinds.add(sub);
    }
    if (m.kind === "kind" && m.target) {
      shownKinds.add(m.target);
      const parent = parentOf.get(m.target);
      if (parent) shownKinds.add(parent);
    }
  }
  const madeByKind = new Map<string, number>();
  for (const id of v.found) {
    madeByKind.set(kindOfItem(id), (madeByKind.get(kindOfItem(id)) ?? 0) + 1);
    const sub = subkindOfItem(id);
    if (sub) madeByKind.set(sub, (madeByKind.get(sub) ?? 0) + 1);
  }

  const level = Math.max(0, v.level ?? 0);
  // The level focus (T-0839): lean to it until FOCUS_MAX_CARDS are on show,
  // then keep it off this card.
  const focus = v.focus ?? null;
  const focusFull = !!focus && v.active.filter((m) => inFocus(bundle, m, focus)).length >= FOCUS_MAX_CARDS;
  const focusOk = (o: string) => !focus || !focusFull || !isOfKind(bundle, o, focus);
  const focusPull = (inIt: boolean) => (focus && !focusFull && inIt ? FOCUS_WEIGHT : 1);
  // make (T-0839): an output not made this run whose depth from what the
  // player holds is in the level's window, widened a step at a time when
  // the window is empty. The target's own recipe size sets the reward.
  const window = depthWindow(level);
  const depthOf = new Map<string, number>();
  for (const out of bundle.outputs) {
    if (found.has(out) || activeTargets.has(out)) continue;
    const d = v.reach.depth(out);
    if (d <= REACH_CAP && focusOk(out)) depthOf.set(out, d);
  }
  let lo = window.min;
  let hi = window.max;
  let makePool = [...depthOf.keys()].filter((o) => depthOf.get(o)! >= lo && depthOf.get(o)! <= hi).sort();
  // Levels 1-3 never widen upward: a new player gets one-step targets or
  // a count card, never a deep one (review, T-0839).
  const capHi = level < 3 ? 1 : REACH_CAP;
  while (makePool.length === 0 && (lo > 1 || hi < capHi)) {
    lo = Math.max(1, lo - 1);
    hi = Math.min(capHi, hi + 1);
    makePool = [...depthOf.keys()].filter((o) => depthOf.get(o)! >= lo && depthOf.get(o)! <= hi).sort();
  }
  const sizeOf = (o: string) => {
    const path = v.reach.path(o);
    return path.length ? path[path.length - 1].all.length : 2;
  };

  // kind: a kind or sub-kind with at least two distinct makeable outputs.
  const outsByKind = new Map<string, Set<string>>();
  for (const r of recipes) {
    const it = bundle.items.get(r.out);
    if (!it?.kind) continue;
    for (const k of it.subkind ? [it.kind, it.subkind] : [it.kind]) {
      if (!outsByKind.has(k)) outsByKind.set(k, new Set());
      outsByKind.get(k)!.add(r.out);
    }
  }
  const kindPool = [...outsByKind.entries()]
    .filter(([k, s]) => s.size >= 2 && !activeTargets.has(k) && !(focusFull && k === focus))
    .map(([k]) => k)
    .sort();
  const canShip = recipes.some((r) => isFinishedThing(bundle, r.out));

  const countKinds = KIND_WEIGHTS.filter(([kind]) => {
    if (kind === "make") return false;
    if (kind === "kind") return kindPool.length > 0;
    if (kind === "ship") return canShip;
    return recipes.length > 0;
  });
  // A challenge is a count mission when one fits (T-0724).
  const challengeCount = !!v.challenge && countKinds.length > 0;
  const available = challengeCount ? countKinds : KIND_WEIGHTS.filter(([kind]) => {
    if (kind === "make") return makePool.length > 0;
    if (activeKinds.has(kind)) return false;
    if (kind === "kind") return kindPool.length > 0;
    if (kind === "ship") return canShip;
    return recipes.length > 0;
  });
  if (available.length === 0) return null;
  // A kind mission only as often as its best kind is wanted (T-0615): when
  // the only kinds on offer are root kinds, "make 2 cosmic" is rare.
  const kindPull = Math.max(0, ...kindPool.map((k) => kindVariety(k, shownKinds, madeByKind)));
  // Likewise a make mission, when every makeable target is a root kind:
  // "make 3 new things" beats a fourth "make sun".
  const makePull = Math.max(0, ...makePool.map((o) => kindVariety(kindOfItem(o), shownKinds, madeByKind)));
  const weighted = available.map(([k, w]): [MissionKind, number] => [
    k,
    k === "kind" ? w * kindPull : k === "make" ? w * Math.max(makePull, 0.25) : w,
  ]);
  const total = weighted.reduce((a, [, w]) => a + w, 0);
  let roll = rand(rng) * total;
  let kind: MissionKind = weighted[weighted.length - 1][0];
  for (const [k, w] of weighted) {
    roll -= w;
    if (roll <= 0) {
      kind = k;
      break;
    }
  }

  let target: string | null = null;
  let need = 1;
  let reward = MISSION_FLAT_REWARD;
  if (kind === "make") {
    // FOCUS_SHARE of make cards come from the focus when it has room.
    const inFocusPool = focus && !focusFull ? makePool.filter((o) => isOfKind(bundle, o, focus)) : [];
    if (inFocusPool.length > 0 && rand(rng) < FOCUS_SHARE) makePool = inFocusPool;
    // Favour the window's lean depth (T-0839), lifetime-new outputs, and
    // kinds not already on show or made a lot (T-0615).
    const weights = makePool.map(
      (o) =>
        ((lifetime.has(o) ? 1 : LIFETIME_NEW_WEIGHT) / (1 + Math.abs(depthOf.get(o)! - window.lean))) *
        kindVariety(kindOfItem(o), shownKinds, madeByKind),
    );
    let r = rand(rng) * weights.reduce((a, w) => a + w, 0);
    target = makePool[makePool.length - 1];
    for (let i = 0; i < makePool.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        target = makePool[i];
        break;
      }
    }
    reward = MISSION_MAKE_REWARD * tierOf(bundle, target) * Math.max(2, sizeOf(target));
  } else if (kind === "kind") {
    // The focus pulls a kind mission only when enough of it can be made
    // now: a focus is picked for its deeper targets, and "make 4 dishes"
    // with two makeable stalls (T-0839 sim: kind cards fell to 16% done).
    const focusNow = !!focus && (outsByKind.get(focus)?.size ?? 0) >= FOCUS_MIN_OUTPUTS;
    target = pickWeightedFrom(rng, kindPool, kindPool.map((k) => kindVariety(k, shownKinds, madeByKind) * focusPull(focusNow && k === focus)));
    need = 2;
  } else if (kind === "ship") {
    need = 2;
  } else if (kind === "chain") {
    reward = 250;
  } else if (kind === "fresh") {
    need = 3;
  }
  // Escalation (T-0721): count missions need more, budgets scale with the
  // count and tighten, and the reward grows with both.
  const baseNeed = need;
  if (kind === "kind" || kind === "ship" || kind === "fresh") need += extraNeed(level);
  if (v.challenge && kind !== "make") need += CHALLENGE_NEED_EXTRA;
  // Pay grows with levels climbed (T-0839); difficulty above follows the level.
  reward = Math.round((reward * rewardScale(v.climbed ?? level) * need * (v.challenge ? CHALLENGE_REWARD : 1)) / baseNeed / 10) * 10;
  const helper = rand(rng) < HELPER_CHANCE ? pickFrom(rng, HELPERS) : null;
  const turns = v.deadlines
    ? Math.round(
        ((missionTurns(kind, kind === "make" && target ? sizeOf(target) : 2) * (kind === "make" && target ? depthOf.get(target) ?? 1 : 1) * need) / baseNeed) *
          turnsScale(level) *
          (v.challenge ? CHALLENGE_TURNS : 1),
      )
    : null;
  const depth = kind === "make" && target ? depthOf.get(target) : undefined;
  return {
    id: v.nextId, kind, target, need, have: 0, reward, helper, dealtAt: v.moves, turns,
    ...(v.challenge ? { challenge: true as const } : {}),
    ...(depth != null ? { depth } : {}),
  };
}

/** One resolved combine, as missions see it. */
export interface MissionTick {
  out: string;
  /** First time this run. */
  uniqueFind: boolean;
  /** Chain multiplier of this step (1 = no chain). */
  mult: number;
  /** The output was shipped (terminal). */
  shipped: boolean;
}

/** Advance a mission by one combine. Returns true if it moved. */
export function advanceMission(m: Mission, bundle: ThemeBundle, t: MissionTick): boolean {
  if (m.have >= m.need) return false;
  let hit = false;
  if (m.kind === "make") hit = t.out === m.target;
  else if (m.kind === "kind") hit = isOfKind(bundle, t.out, m.target);
  else if (m.kind === "ship") hit = t.shipped && isFinishedThing(bundle, t.out);
  else if (m.kind === "chain") hit = t.mult >= CHAIN_MULT;
  else if (m.kind === "fresh") hit = t.uniqueFind;
  if (hit) m.have++;
  return hit;
}

/** Item ids the dealer should help with: for each open `make` card, the
 *  next step on its path that can be made now (T-0839), or the target
 *  itself once it can be made (or with no `reach`). */
export function missionTargets(missions: Mission[] | null, reach?: Reach): string[] {
  if (!missions) return [];
  const out: string[] = [];
  for (const m of missions) {
    if (m.kind !== "make" || !m.target || m.have >= m.need) continue;
    const step = reach?.path(m.target).find((rc) => reach.depth(rc.out) === 1);
    out.push(step ? step.out : m.target);
  }
  return out;
}

/** Short player-facing text for a mission card (the shared missionTitle, T-0679). */
export function missionLabel(m: Mission, bundle: ThemeBundle): string {
  return missionTitle(m, (id) => bundle.items.get(id)?.name ?? id);
}

const HELPER_NAMES: Record<MissionHelper, string> = {
  swaps: "swap", hints: "hint", pulls: "pull", mv: "move",
};

/** Turns left on a mission, or null with no deadline. */
export function turnsLeft(m: Mission, moves: number): number | null {
  return m.turns == null ? null : Math.max(0, m.dealtAt + m.turns - moves);
}

/** "+400" or "+400 · +1 swap". */
export function missionReward(m: Mission): string {
  return m.helper ? `+${m.reward} · +1 ${HELPER_NAMES[m.helper]}` : `+${m.reward}`;
}
