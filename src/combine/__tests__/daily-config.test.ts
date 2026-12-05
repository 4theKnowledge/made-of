import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildAllDailyBundles, buildThemeBundle } from "../data";
import { normaliseDailyConfig } from "../daily-config";
import { newGame } from "../engine";
import { serialiseBundle, hydrateBundle } from "../serialise";

describe("normaliseDailyConfig", () => {
  it("returns null for null / undefined / empty object", () => {
    expect(normaliseDailyConfig(null)).toBeNull();
    expect(normaliseDailyConfig(undefined)).toBeNull();
    expect(normaliseDailyConfig({})).toBeNull();
  });

  it("drops the removed guestIngredient field (T-0382)", () => {
    expect(normaliseDailyConfig({ guestIngredient: { perRun: 2, minBand: 7 } })).toBeNull();
    expect(
      normaliseDailyConfig({ guestIngredient: { perRun: 2, minBand: 7 }, manifest: { size: 5 } }),
    ).toEqual({ manifest: { size: 5, partnerBias: 0.3 } });
  });

  it("silently ignores unknown keys (e.g. legacy targetDiscoveries / maxAges)", () => {
    // Pre-T-0240 configs may still carry targetDiscoveries or targetByDow
    // in the DB. Normaliser drops them silently so a stale row doesn't
    // choke. Only the known branches are preserved.
    expect(normaliseDailyConfig({ targetDiscoveries: 40 })).toBeNull();
    expect(normaliseDailyConfig({ targetByDow: { "0": 10 } })).toBeNull();
    expect(normaliseDailyConfig({ maxAges: 5 })).toBeNull();
    expect(
      normaliseDailyConfig({
        maxAges: 5,
        targetDiscoveries: 40,
        guestIngredient: { perRun: 1, minBand: 8 },
        manifest: { size: 4 },
      }),
    ).toEqual({ manifest: { size: 4, partnerBias: 0.3 } });
  });

  // T-0240: manifest branch
  it("accepts a minimal manifest config and fills defaults", () => {
    expect(normaliseDailyConfig({ manifest: { pool: "everything" } })).toEqual({
      manifest: { pool: "everything", size: 8, partnerBias: 0.3 },
    });
  });

  it("accepts a full manifest config with pins", () => {
    expect(
      normaliseDailyConfig({
        manifest: {
          pool: "everyday",
          size: 10,
          pins: ["item-a", "item-b"],
          partnerBias: 0.5,
        },
      }),
    ).toEqual({
      manifest: {
        pool: "everyday",
        size: 10,
        pins: ["item-a", "item-b"],
        partnerBias: 0.5,
      },
    });
  });

  it("pool is an optional target filter (T-0384)", () => {
    expect(normaliseDailyConfig({ manifest: {} })).toEqual({
      manifest: { size: 8, partnerBias: 0.3 },
    });
  });

  it("accepts bonusSize and drops 0 (T-0383)", () => {
    expect(normaliseDailyConfig({ manifest: { size: 5, bonusSize: 3 } })).toEqual({
      manifest: { size: 5, bonusSize: 3, partnerBias: 0.3 },
    });
    expect(normaliseDailyConfig({ manifest: { size: 5, bonusSize: 0 } })).toEqual({
      manifest: { size: 5, partnerBias: 0.3 },
    });
    expect(() => normaliseDailyConfig({ manifest: { size: 5, bonusSize: 7 } })).toThrow(/bonusSize/);
    expect(() => normaliseDailyConfig({ manifest: { size: 5, bonusSize: 1.5 } })).toThrow(/bonusSize/);
  });

  it("rejects malformed manifest", () => {
    expect(() => normaliseDailyConfig({ manifest: { pool: "" } })).toThrow(/pool/);
    expect(() =>
      normaliseDailyConfig({ manifest: { pool: "x", size: 0 } }),
    ).toThrow(/size/);
    expect(() =>
      normaliseDailyConfig({ manifest: { pool: "x", size: 13 } }),
    ).toThrow(/size/);
    expect(() =>
      normaliseDailyConfig({ manifest: { pool: "x", size: 8, partnerBias: -0.1 } }),
    ).toThrow(/partnerBias/);
    expect(() =>
      normaliseDailyConfig({ manifest: { pool: "x", size: 8, partnerBias: 2.5 } }),
    ).toThrow(/partnerBias/);
  });

  it("rejects pins longer than size", () => {
    expect(() =>
      normaliseDailyConfig({
        manifest: { pool: "x", size: 6, pins: ["a", "b", "c", "d", "e", "f", "g"] },
      }),
    ).toThrow(/pins length/);
  });

  it("rejects duplicate pins", () => {
    expect(() =>
      normaliseDailyConfig({
        manifest: { pool: "x", size: 8, pins: ["a", "b", "a"] },
      }),
    ).toThrow(/unique/);
  });
});

describe("buildThemeBundle with dailyConfig", () => {
  const snapshot = buildSnapshot(toRows(loadKnowledgeBase()));
  const endless = buildThemeBundle(snapshot, "everything");

  it("endless bundle has no dailyConfig", () => {
    expect(endless.dailyConfig).toBeNull();
  });

  it("daily recipes are exactly the endless recipes (no cap, no guest duplicates — T-0382)", () => {
    const daily = buildThemeBundle(snapshot, "everything", 0, "daily", { manifest: { size: 5 } });
    expect(daily.recipes.length).toBe(endless.recipes.length);
  });

  it("buildAllDailyBundles with null config returns an endless-shaped bundle", () => {
    const d = buildAllDailyBundles(snapshot, {}, { everything: null });
    expect(d.everything.theme.ages.length).toBe(endless.theme.ages.length);
  });

  it("serialising + hydrating a daily bundle preserves dailyConfig", () => {
    const daily = buildThemeBundle(snapshot, "everything", 0, "daily", { manifest: { size: 5, bonusSize: 2 } });
    const rehydrated = hydrateBundle(serialiseBundle(daily));
    expect(rehydrated.dailyConfig?.manifest?.bonusSize).toBe(2);
  });

  it("newGame on a daily bundle starts at chapter 0", () => {
    const daily = buildThemeBundle(snapshot, "everything", 0, "daily", { manifest: { size: 5 } });
    const { state } = newGame("everything", daily, { daily: "2026-01-01", size: 6 });
    expect(state.chapter).toBe(0);
  });
});
