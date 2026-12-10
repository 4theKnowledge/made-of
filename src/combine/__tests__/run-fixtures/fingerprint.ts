/**
 * Fingerprints for recorded-run fixtures (T-0499).
 *
 * Pure and platform-free on purpose: the same code has to run under
 * vitest today and under Jest in the native app later (runbook
 * 10_12_2026-REACT-NATIVE-PORT.md, Phase 1c), so no node:crypto.
 */

import type { Event, GameState } from "../../engine";

/** JSON with object keys sorted, so key order never changes a hash.
 *  `undefined` object fields are dropped, as JSON.stringify does. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => (v === undefined ? "null" : canonicalJson(v))).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

/** 64-bit fingerprint as 16 hex chars: two FNV-1a 32-bit passes with
 *  different offsets. Not cryptographic; it only has to notice change. */
export function fingerprint(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193 ^ 0x2f) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

export function stateHash(state: GameState): string {
  return fingerprint(canonicalJson(state));
}

export function eventsHash(events: Event[]): string {
  return fingerprint(canonicalJson(events));
}

/** The readable part of a fixture's expectation: when a replay drifts,
 *  these show what changed before anyone has to diff a state hash. */
export interface RunSummary {
  score: number;
  moves: number;
  made: number;
  over: boolean;
  found: number;
  chapter: number;
  missionsDone: number;
  lives: number | null;
  manifestFound: number;
  bonusFound: number;
  coreTurns: number | null;
  helpers: { swap: number; clear: number; hint: number; mv: number; shore: number; pluck: number; pull: number };
  undos: number;
  events: Record<string, number>;
}

export function summarise(state: GameState, events: Event[]): RunSummary {
  const counts: Record<string, number> = {};
  for (const e of events) counts[e.type] = (counts[e.type] ?? 0) + 1;
  const sorted: Record<string, number> = {};
  for (const k of Object.keys(counts).sort()) sorted[k] = counts[k];
  return {
    score: state.score,
    moves: state.moves,
    made: state.made,
    over: state.over,
    found: state.found.length,
    chapter: state.chapter,
    missionsDone: state.missionsDone,
    lives: state.lives,
    manifestFound: state.manifestFound.length,
    bonusFound: state.bonusFound.length,
    coreTurns: state.coreTurns,
    helpers: {
      swap: state.swaps,
      clear: state.clears,
      hint: state.hints,
      mv: state.mv,
      shore: state.shore,
      pluck: state.pluck,
      pull: state.pulls,
    },
    undos: state.undos,
    events: sorted,
  };
}
