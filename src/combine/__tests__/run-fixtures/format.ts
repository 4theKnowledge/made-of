/**
 * Recorded-run fixture format (T-0499).
 *
 * A fixture is one whole Combine run: the frozen theme bundle it was
 * played on, the options it started with, every action in order, and
 * what the engine produced. The replay test (run-fixtures.test.ts)
 * replays each one and fails if anything differs, so any change to the
 * reducer's output shows up as a failing fixture. That is exactly the
 * set of changes that needs an ENGINE_VERSION bump (CLAUDE.md).
 *
 * Bundles are frozen to JSON next to the runs, so editing the knowledge
 * base never breaks a fixture: only engine changes do.
 *
 * Regenerate after an intended engine change, in the same commit as the
 * ENGINE_VERSION bump:
 *
 *   npm run fixtures:record
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Action } from "../../engine";
import { hydrateBundle, type SerialisedBundle } from "../../serialise";
import type { ThemeBundle } from "../../types";
import type { Mode, ThemeKey } from "@made-of/core/combine/types";
import type { RunSummary } from "./fingerprint";

export const FIXTURE_DIR = join(__dirname, "..", "fixtures", "runs");
export const BUNDLE_DIR = join(FIXTURE_DIR, "bundles");

/** The `newGame` options a fixture starts from. Mirrors what the client
 *  and `newServerGame` pass; only plain JSON values. */
export interface FixtureStart {
  theme: ThemeKey;
  mode: Mode;
  daily: string | null;
  size: number;
  seed: number;
  manifest?: string[] | null;
  manifestPartnerBias?: number | null;
  bonus?: string[] | null;
  starterPool?: string[];
  lifetimeKnown?: string[];
}

export interface RunFixture {
  name: string;
  description: string;
  engineVersion: number;
  /** File name (without .json) under fixtures/runs/bundles. */
  bundle: string;
  start: FixtureStart;
  actions: Action[];
  expect: {
    /** Hash of the state straight after newGame. */
    initialStateHash: string;
    finalStateHash: string;
    /** Hash of every event, newGame's included, in order. */
    eventsHash: string;
    summary: RunSummary;
  };
}

export function loadBundle(name: string): ThemeBundle {
  const raw = JSON.parse(readFileSync(join(BUNDLE_DIR, `${name}.json`), "utf8")) as SerialisedBundle;
  return hydrateBundle(raw);
}

export function loadFixtures(): RunFixture[] {
  return readdirSync(FIXTURE_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(FIXTURE_DIR, f), "utf8")) as RunFixture);
}
