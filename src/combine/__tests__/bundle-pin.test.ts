/**
 * Pinned run bundles (T-0767): the content key, the store-and-load round
 * trip, and pruning. A pinned bundle must replay a run exactly as the
 * bundle it was pinned from, or a run would re-score after a restart.
 */

import { describe, expect, it, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { newGame, reduce } from "../engine";
import { serialiseBundle } from "../serialise";
import { bundleContentKey, bundleForStoredRun, loadPinnedBundle, pinBundle, pruneBundles, PRUNE_AFTER_MS } from "../bundle-pin";
import { stateHash } from "./run-fixtures/fingerprint";
import { loadBundle, loadFixtures } from "./run-fixtures/format";
import { getDb, schema } from "@/db/client";

const fixture = loadFixtures().find((f) => f.start.mode === "endless")!;
const base = loadBundle(fixture.bundle);

describe("bundleContentKey", () => {
  it("is the same for the same content and changes with it", () => {
    const a = serialiseBundle(base);
    const b = serialiseBundle(loadBundle(fixture.bundle));
    expect(bundleContentKey(a)).toBe(bundleContentKey(b));
    expect(bundleContentKey(a)).toMatch(/^[0-9a-f]{32}$/);
    const changed = { ...a, recipes: a.recipes.slice(1) };
    expect(bundleContentKey(changed)).not.toBe(bundleContentKey(a));
  });
});

const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb("pinned bundles (db)", () => {
  const theme = `test-pin-${randomUUID().slice(0, 8)}`;
  const keys: string[] = [];
  const runIds: string[] = [];

  afterAll(async () => {
    const db = getDb();
    if (runIds.length) await db.delete(schema.combineRuns).where(inArray(schema.combineRuns.id, runIds));
    if (keys.length) await db.delete(schema.combineBundles).where(inArray(schema.combineBundles.key, keys));
  });

  it("stores once, loads back, and replays a run exactly as the bundle it came from", async () => {
    const first = await pinBundle(base, "endless", theme);
    keys.push(first.key);
    const again = await pinBundle(base, "endless", theme);
    expect(again.key).toBe(first.key);
    const rows = await getDb().select().from(schema.combineBundles).where(eq(schema.combineBundles.key, first.key));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ theme, mode: "endless" });

    const loaded = await loadPinnedBundle(first.key);
    expect(loaded).not.toBeNull();
    let state = newGame(fixture.start.theme, loaded!.bundle, fixture.start).state;
    for (const action of fixture.actions) state = reduce(state, loaded!.bundle, action).state;
    expect(stateHash(state)).toBe(fixture.expect.finalStateHash);

    expect(await loadPinnedBundle("0".repeat(32))).toBeNull();
  });

  it("gives a stored run its pinned bundle", async () => {
    const { key, bundle } = await pinBundle(base, "endless", theme);
    expect(await bundleForStoredRun({ mode: "endless", theme, dailyKey: null, bundleKey: key })).toBe(bundle);
  });

  it("prunes old bundles no active run holds, and keeps the rest", async () => {
    const db = getDb();
    const held = { ...serialiseBundle(base), recipes: serialiseBundle(base).recipes.slice(2) };
    const heldKey = bundleContentKey(held);
    const loose = { ...serialiseBundle(base), recipes: serialiseBundle(base).recipes.slice(3) };
    const looseKey = bundleContentKey(loose);
    const fresh = { ...serialiseBundle(base), recipes: serialiseBundle(base).recipes.slice(4) };
    const freshKey = bundleContentKey(fresh);
    keys.push(heldKey, looseKey, freshKey);
    const old = new Date(Date.now() - PRUNE_AFTER_MS - 60_000);
    await db.insert(schema.combineBundles).values([
      { key: heldKey, theme, mode: "endless", bundle: held as unknown as object, createdAt: old },
      { key: looseKey, theme, mode: "endless", bundle: loose as unknown as object, createdAt: old },
      { key: freshKey, theme, mode: "endless", bundle: fresh as unknown as object },
    ]);
    const [run] = await db
      .insert(schema.combineRuns)
      .values({
        ownerKind: "anon",
        ownerId: `test-pin-${theme}`,
        mode: "endless",
        theme,
        dailyKey: "",
        seed: 1,
        stateJson: {},
        bundleKey: heldKey,
      })
      .returning();
    runIds.push(run.id);

    expect(await pruneBundles()).toBeGreaterThanOrEqual(1);
    const left = await db
      .select({ key: schema.combineBundles.key })
      .from(schema.combineBundles)
      .where(inArray(schema.combineBundles.key, [heldKey, looseKey, freshKey]));
    expect(left.map((r) => r.key).sort()).toEqual([heldKey, freshKey].sort());
  });
});
