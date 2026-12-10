import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import { getDb, schema } from "@/db/client";
import { craftRoutes } from "@made-of/contract/craft";
import { cleanup, expectContract, expectError, expectRateLimit, guest, user, type Client, type ContractBody, type Res } from "./harness";

/*
 * Local helpers (this file only):
 * - `expectContract` checks against `craftRoutes` directly, so the file runs
 *   and types on its own whether or not routes.ts spreads them yet.
 * - `walk` follows hints from nothing to the target.
 * - afterAll removes the `craft` progress rows this file's wins wrote
 *   (`progress.user_id` has no FK, so account deletion leaves them).
 */


const touched = new Set<string>();

afterAll(async () => {
  if (touched.size) await getDb().delete(schema.progress).where(inArray(schema.progress.userId, [...touched]));
  await cleanup();
});

/** An easy target (shortest par) and its code. */
let target: { code: string; slug: string; name: string; par: number };
/** The full picker list and the easy-only list (the picker is slow: ~12 s a call on the dev server). */
let all: ContractBody<"GET /api/craft/picker">["results"];
let easy: ContractBody<"GET /api/craft/picker">["results"];

beforeAll(async () => {
  const c = guest();
  all = expectContract("GET /api/craft/picker", await c.get("/api/craft/picker")).results;
  easy = expectContract("GET /api/craft/picker", await c.get("/api/craft/picker", { difficulty: "easy" })).results;
  expect(easy.length).toBeGreaterThan(0);
  target = easy[0];
}, 120_000);

/** Follow hints from nothing until the target is makeable. Returns what's held. */
async function walk(c: Client): Promise<string[]> {
  const have: string[] = [];
  for (let i = 0; i < target.par * 4; i++) {
    const state = expectContract("POST /api/craft/state", await c.post("/api/craft/state", { haveCodes: have, targetCode: target.code }));
    if (state.ready.some((r) => r.code === target.code)) return have;
    const { hint } = expectContract("POST /api/craft/hint", await c.post("/api/craft/hint", { haveCodes: have, targetCode: target.code }));
    expect(hint, "a hint while the target is still missing").not.toBeNull();
    // One step: the hint is something makeable right now.
    expect(state.ready.map((r) => r.code)).toContain(hint!.code);
    const made = expectContract("POST /api/craft/make", await c.post("/api/craft/make", { haveCodes: have, makeCode: hint!.code }));
    expect(made).toMatchObject({ ok: true, won: false });
    have.push(hint!.code);
  }
  throw new Error("hints never reached the target");
}

describe("Craft picker", () => {
  it("lists targets with codes and names, sorted by par", () => {
    expect(all.length).toBeGreaterThan(0);
    for (let i = 1; i < all.length; i++) expect(all[i].par).toBeGreaterThanOrEqual(all[i - 1].par);
  });

  it("filters by difficulty and name", async () => {
    expect(easy.map((r) => r.code)).toEqual(all.filter((r) => r.difficulty === "easy").map((r) => r.code));
    const c = guest();
    const { results } = expectContract("GET /api/craft/picker", await c.get("/api/craft/picker", { q: target.name.toUpperCase() }));
    expect(results.map((r) => r.code)).toContain(target.code);
    expect(results.every((r) => r.name.toLowerCase().includes(target.name.toLowerCase()))).toBe(true);
    // An unknown difficulty filters to nothing rather than 400.
    const none = expectContract("GET /api/craft/picker", await c.get("/api/craft/picker", { difficulty: "bogus" }));
    expect(none.results).toEqual([]);
  }, 120_000);

  it("never lists canary or non-live items", async () => {
    const hidden = await getDb()
      .select({ slug: schema.items.slug })
      .from(schema.items)
      .where(eq(schema.items.isCanary, true));
    const notLive = await getDb()
      .select({ slug: schema.items.slug })
      .from(schema.items)
      .where(inArray(schema.items.status, ["draft", "review"]));
    const listed = new Set(all.map((r) => r.slug));
    for (const h of [...hidden, ...notLive]) expect(listed.has(h.slug), h.slug).toBe(false);
  });

  it("rate limit: scratch refuses past 120 a minute from one visitor", async () => {
    const c = guest();
    // Malformed bodies still take a token and skip the graph work.
    await expectRateLimit(() => c.post("/api/craft/make", {}), 120);
  });
});

describe("Craft state", () => {
  it("from nothing: the target's recipes one level deep, what's ready now, not won", async () => {
    const s = expectContract("POST /api/craft/state", await guest().post("/api/craft/state", { haveCodes: [], targetCode: target.code }));
    expect(s.target.code).toBe(target.code);
    expect(s.par).toBe(target.par);
    expect(s.won).toBe(false);
    expect(s.missing).toBeGreaterThan(0);
    expect(s.ready.length).toBeGreaterThan(0);
    expect(s.targetRecipes.length).toBeGreaterThan(0);
    expect(s.bestRecipeIndex).toBeLessThan(s.targetRecipes.length);
    expect(s.targetRecipes.flatMap((r) => r.requires).every((x) => x.have === false)).toBe(true);
  });

  it("won once the target is held", async () => {
    const s = expectContract(
      "POST /api/craft/state",
      await guest().post("/api/craft/state", { haveCodes: [target.code], targetCode: target.code }),
    );
    expect(s).toMatchObject({ won: true, missing: 0 });
  });

  it("bad input 400, unknown target 404", async () => {
    const c = guest();
    expectError(await c.post("/api/craft/state", "{nope"), 400);
    expectError(await c.post("/api/craft/state", {}), 400);
    expectError(await c.post("/api/craft/state", { haveCodes: "x", targetCode: target.code }), 400);
    expectError(await c.post("/api/craft/state", { haveCodes: ["bad"], targetCode: target.code }), 400);
    expectError(await c.post("/api/craft/state", { haveCodes: [], targetCode: "bad" }), 400);
    expectError(await c.post("/api/craft/state", { haveCodes: [], targetCode: "zzzzzzzz" }), 404);
  });
});

describe("Craft hint", () => {
  it("one makeable item, never the recipe tree; null once nothing is missing", async () => {
    const c = guest();
    const res = await c.post("/api/craft/hint", { haveCodes: [], targetCode: target.code });
    const { hint } = expectContract("POST /api/craft/hint", res);
    expect(hint).not.toBeNull();
    // The whole body is one {code, slug, name}: at most one item code in it.
    expect(res.text.match(/"[0-9abcdefghjkmnpqrstvwxyz]{8}"/g)).toHaveLength(1);

    const held = expectContract("POST /api/craft/hint", await c.post("/api/craft/hint", { haveCodes: [target.code], targetCode: target.code }));
    expect(held.hint).toBeNull();
  });

  it("following hints reaches the target, one step at a time", async () => {
    const have = await walk(guest());
    expect(have.length).toBeGreaterThan(0);
  });

  it("bad input 400, unknown target 404", async () => {
    const c = guest();
    expectError(await c.post("/api/craft/hint", {}), 400);
    expectError(await c.post("/api/craft/hint", { haveCodes: [1], targetCode: target.code }), 400);
    expectError(await c.post("/api/craft/hint", { haveCodes: [], targetCode: "zzzzzzzz" }), 404);
  });
});

describe("Craft make", () => {
  it("not craftable from what's held; unknown 404; bad input 400", async () => {
    const c = guest();
    const no = expectContract("POST /api/craft/make", await c.post("/api/craft/make", { haveCodes: [], makeCode: target.code }));
    expect(no).toEqual({ ok: false, reason: "not_craftable" });
    expectError(await c.post("/api/craft/make", { haveCodes: [], makeCode: "zzzzzzzz" }), 404);
    expectError(await c.post("/api/craft/make", { haveCodes: [] }), 400);
    expectError(await c.post("/api/craft/make", { haveCodes: ["nope"], makeCode: target.code }), 400);
    expectError(await c.post("/api/craft/make", "{nope"), 400);
  });

  it("guest win: won, nothing to record", async () => {
    const c = guest();
    const have = await walk(c);
    const res = await c.post("/api/craft/make", { haveCodes: have, makeCode: target.code, targetCode: target.code });
    const made = expectContract("POST /api/craft/make", res);
    expect(made).toMatchObject({ ok: true, won: true, item: { code: target.code, slug: target.slug } });

    // Without a targetCode it's just a make, not a win.
    const plain = expectContract("POST /api/craft/make", await c.post("/api/craft/make", { haveCodes: have, makeCode: target.code }));
    expect(plain).toMatchObject({ ok: true, won: false });
  });

  it("signed-in win records one craft result for the caller, clamped", async () => {
    const c = await user("craft-win");
    const [u] = await getDb().select({ id: schema.authUser.id }).from(schema.authUser).where(eq(schema.authUser.email, c.email!));
    touched.add(u.id);
    const have = await walk(c);
    const made = expectContract(
      "POST /api/craft/make",
      await c.post("/api/craft/make", {
        haveCodes: have,
        makeCode: target.code,
        targetCode: target.code,
        moves: 0,
        hints: -5,
        stars: 99,
        points: 1e9,
        timeMs: 1234,
      }),
    );
    expect(made).toMatchObject({ ok: true, won: true });

    const rows = await getDb()
      .select({ ref: schema.progress.ref, result: schema.progress.result })
      .from(schema.progress)
      .where(and(eq(schema.progress.userId, u.id), eq(schema.progress.kind, "craft")));
    expect(rows).toEqual([
      {
        ref: target.slug,
        result: { moves: target.par, par: target.par, hints: 0, timeMs: 1234, stars: 3, points: 1000, badHides: 0 },
      },
    ]);
  });
});
