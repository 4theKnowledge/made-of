/**
 * Starting a server run (T-0501): engine-version check, seed minting and
 * `newServerGame`, against a recorded fixture bundle. Bundle loading from
 * the DB (`bundleForRun`, `dailyManifestForRun`, `loadLifetimeKnown`) is
 * covered by the contract suite.
 */

import { describe, expect, it } from "vitest";
import { ENGINE_VERSION } from "../engine";
import { dailySeed } from "../rng";
import { isEngineVersionCurrent, mintSeed, newServerGame } from "../server-engine";
import { stateHash } from "./run-fixtures/fingerprint";
import { loadBundle, loadFixtures } from "./run-fixtures/format";

const fixtures = loadFixtures();
const fixture = (name: string) => fixtures.find((f) => f.name === name)!;

describe("isEngineVersionCurrent", () => {
  it("accepts only the running engine version", () => {
    expect(isEngineVersionCurrent(ENGINE_VERSION)).toBe(true);
    expect(isEngineVersionCurrent(ENGINE_VERSION - 1)).toBe(false);
    expect(isEngineVersionCurrent(ENGINE_VERSION + 1)).toBe(false);
  });
});

describe("mintSeed", () => {
  it("gives every player the same seed for a daily", () => {
    expect(mintSeed("daily", "2026-12-10")).toBe(dailySeed("2026-12-10"));
    expect(mintSeed("daily", "2026-12-10")).toBe(mintSeed("daily", "2026-12-10"));
    expect(mintSeed("daily", "2026-12-11")).not.toBe(mintSeed("daily", "2026-12-10"));
  });

  it("mints a fresh 31-bit seed for endless and fast", () => {
    const seeds = new Set<number>();
    for (let i = 0; i < 20; i++) {
      for (const mode of ["endless", "fast"] as const) {
        const s = mintSeed(mode, null);
        expect(Number.isInteger(s)).toBe(true);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThan(2 ** 31);
        seeds.add(s);
      }
    }
    // 40 draws from 2^31: a repeat would mean the seed isn't random.
    expect(seeds.size).toBe(40);
    // A daily with no day key is treated like any other fresh run.
    expect(mintSeed("daily", null)).not.toBe(mintSeed("daily", null));
  });
});

describe("newServerGame", () => {
  it("starts a daily the same way the recorded client did", () => {
    const f = fixture("daily-core-and-bonus");
    const bundle = loadBundle(f.bundle);
    const state = newServerGame({
      mode: "daily",
      theme: f.start.theme,
      dailyKey: f.start.daily,
      seed: f.start.seed,
      bundle,
      manifest: f.start.manifest,
      manifestPartnerBias: f.start.manifestPartnerBias,
      bonus: f.start.bonus,
      // Ignored outside endless.
      lifetimeKnown: [...bundle.mid].slice(0, 5),
    });
    expect(state.mode).toBe("daily");
    expect(state.daily).toBe(f.start.daily);
    // Same initial state the recorded client run started from.
    expect(stateHash(state)).toBe(f.expect.initialStateHash);
    expect(state.manifest).toEqual(f.start.manifest);
    expect(state.bonus).toEqual(f.start.bonus);
    expect(state.lifetimeKnown ?? []).toEqual([]);
    // Same inputs, same board: the server and every client agree.
    const again = newServerGame({
      mode: "daily",
      theme: f.start.theme,
      dailyKey: f.start.daily,
      seed: f.start.seed,
      bundle,
      manifest: f.start.manifest,
      manifestPartnerBias: f.start.manifestPartnerBias,
      bonus: f.start.bonus,
    });
    expect(again).toEqual(state);
  });

  it("seeds endless with the player's lifetime collection", () => {
    const f = fixture("endless-returning-large");
    const bundle = loadBundle(f.bundle);
    const known = f.start.lifetimeKnown ?? [];
    expect(known.length).toBeGreaterThan(0);
    const state = newServerGame({
      mode: "endless",
      theme: f.start.theme,
      dailyKey: null,
      seed: f.start.seed,
      bundle,
      lifetimeKnown: known,
    });
    expect(state.mode).toBe("endless");
    // The starter pool newServerGame derives (collection ∩ mid) matches
    // the one the recorded client passed.
    expect(stateHash(state)).toBe(f.expect.initialStateHash);
    expect(state.manifest ?? null).toBeNull();
    expect(state.lifetimeKnown?.length ?? 0).toBeGreaterThan(0);
    for (const id of state.lifetimeKnown ?? []) expect(known).toContain(id);
  });
});
