import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({ getDb: () => ({}), schema: {} }));

import { loadKnowledgeBase } from "../data/load";
import { toRows } from "../data/rows";
import { buildSnapshot } from "./snapshot";
import { buildClosedSet, generatePuzzle } from "./link";
import { checkPair, isEditableDay, MAX_PAR, MIN_PAR } from "./link-schedule";

const rows = toRows(loadKnowledgeBase());
const snap = buildSnapshot(rows);
const closed = buildClosedSet(snap);
const slug = (id: string) => snap.nodes.get(id)!.slug;

describe("Link schedule (T-0480)", () => {
  it("keeps the generator's pick for a day unless a seed is given", () => {
    const a = generatePuzzle(snap, closed, "2027-01-05");
    expect(generatePuzzle(snap, closed, "2027-01-05", "2027-01-05")).toEqual(a);
    const re = generatePuzzle(snap, closed, "2027-01-05", "2027-01-05#1");
    expect(re.n).toBe(a.n);
    expect(`${re.startId}>${re.goalId}`).not.toBe(`${a.startId}>${a.goalId}`);
  });

  it("accepts a generated pair by slug, with its par", () => {
    const g = generatePuzzle(snap, closed, "2027-01-06");
    expect(checkPair(snap, closed, slug(g.startId), slug(g.goalId))).toEqual({
      ok: true,
      startId: g.startId,
      goalId: g.goalId,
      par: g.par,
    });
  });

  it("rejects unknown, identical and hub items", () => {
    const g = generatePuzzle(snap, closed, "2027-01-07");
    expect(checkPair(snap, closed, "no-such-thing", slug(g.goalId))).toMatchObject({ error: "unknown_item" });
    expect(checkPair(snap, closed, slug(g.startId), slug(g.startId))).toMatchObject({ error: "same_item" });
    const hub = [...closed][0];
    expect(checkPair(snap, closed, hub, slug(g.goalId))).toMatchObject({ error: "hub_item" });
  });

  it("keeps par inside the bounds", () => {
    expect(MIN_PAR).toBeLessThanOrEqual(4);
    expect(MAX_PAR).toBeGreaterThanOrEqual(7);
    // A direct neighbour is too easy.
    const g = generatePuzzle(snap, closed, "2027-01-08");
    const near = [...snap.nodes.keys()].find((id) => {
      if (closed.has(id) || id === g.startId) return false;
      const r = checkPair(snap, closed, g.startId, id);
      return !r.ok && r.error === "par_out_of_range" && (r.par ?? 0) < MIN_PAR;
    });
    expect(near).toBeDefined();
  });

  it("locks days a player could have open", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(isEditableDay("2026-12-10", now)).toBe(false);
    expect(isEditableDay("2026-12-11", now)).toBe(false);
    expect(isEditableDay("2026-12-12", now)).toBe(true);
  });
});
