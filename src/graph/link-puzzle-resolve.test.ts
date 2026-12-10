import { beforeAll, describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../data/load";
import { toRows } from "../data/rows";
import { buildCodeMap } from "./codes";
import { buildClosedSet, freeplayPar, generatePuzzle } from "./link";
import { makeLiveSnapshot, type LiveSnapshot } from "./live";
import { resolvePuzzle } from "./link-puzzle";
import { buildSnapshot } from "./snapshot";

/**
 * Free-play puzzle resolution (T-0501). The server turns two public item
 * codes into a puzzle and returns only its length (par), never the path.
 * The daily branch reads `daily_puzzles` and is covered by the contract
 * suite; here we only check it refuses a day that isn't open.
 */

let live: LiveSnapshot;
let pair: { startId: string; goalId: string; par: number };
const code = (id: string) => live.codeForId(id)!;

beforeAll(() => {
  const snapshot = buildSnapshot(toRows(loadKnowledgeBase()));
  live = makeLiveSnapshot({
    snapshot,
    itemCodes: buildCodeMap(
      [...snapshot.nodes.values()].map((n) => n.slug),
      "test-seed",
    ),
    linkCodes: buildCodeMap([], "test-seed:links"),
    closed: buildClosedSet(snapshot),
    kindPictograms: new Map(),
    version: 1,
  });
  pair = generatePuzzle(live.snapshot, live.closed, "2026-12-10");
});

describe("resolvePuzzle: free play", () => {
  it("resolves two codes to ids and par, and nothing else", async () => {
    const r = await resolvePuzzle(live, {
      free: { start: code(pair.startId), goal: code(pair.goalId) },
    });
    expect(r).toEqual({
      ok: true,
      day: null,
      startId: pair.startId,
      goalId: pair.goalId,
      par: freeplayPar(live.snapshot, pair.startId, pair.goalId, live.closed),
    });
  });

  it("rejects malformed codes with 400", async () => {
    expect(await resolvePuzzle(live, { free: { start: "nope", goal: code(pair.goalId) } })).toEqual({
      ok: false,
      status: 400,
      error: "bad_request",
    });
  });

  it("rejects well-formed codes for no item with 404", async () => {
    const taken = new Set([...live.snapshot.nodes.keys()].map(code));
    const len = code(pair.startId).length;
    const unused = [..."0123456789"].map((ch) => ch.repeat(len)).find((c) => !taken.has(c))!;
    expect(await resolvePuzzle(live, { free: { start: unused, goal: code(pair.goalId) } })).toEqual({
      ok: false,
      status: 404,
      error: "no_puzzle",
    });
  });

  it("rejects a pair with no path with 422", async () => {
    // Start and goal the same item: no puzzle to play.
    expect(
      await resolvePuzzle(live, { free: { start: code(pair.startId), goal: code(pair.startId) } }),
    ).toEqual({ ok: false, status: 422, error: "no_path" });
  });
});

describe("resolvePuzzle: free play on a closed hub (T-0556)", () => {
  it("refuses a hub at either end with 400 closed_hub, as the start route does", async () => {
    const hub = [...live.closed].find((id) => live.snapshot.nodes.get(id)!.tier !== "F")!;
    const bad = { ok: false, status: 400, error: "closed_hub" };
    expect(await resolvePuzzle(live, { free: { start: code(hub), goal: code(pair.goalId) } })).toEqual(bad);
    expect(await resolvePuzzle(live, { free: { start: code(pair.startId), goal: code(hub) } })).toEqual(bad);
  });
});

describe("resolvePuzzle: daily", () => {
  it("refuses a day that isn't open anywhere without touching the DB", async () => {
    expect(await resolvePuzzle(live, { date: "1999-01-01" })).toEqual({
      ok: false,
      status: 400,
      error: "closed_day",
    });
  });
});
