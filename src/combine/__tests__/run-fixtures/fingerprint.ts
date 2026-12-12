/**
 * Fingerprints for recorded-run fixtures (T-0499).
 *
 * Pure and platform-free on purpose: the same code has to run under
 * vitest today and under Jest in the native app later (runbook
 * 10_12_2026-REACT-NATIVE-PORT.md, Phase 1c), so no node:crypto.
 */

import type { Event, GameState } from "../../engine";

export { canonicalJson, fingerprint } from "@made-of/core/combine/engine/fingerprint";
import { canonicalJson, fingerprint } from "@made-of/core/combine/engine/fingerprint";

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
