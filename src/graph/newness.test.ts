import { describe, expect, it } from "vitest";
import { isNewNode, newThisWeek, NEW_WEEK_MAX } from "./newness";
import type { GraphNode } from "./types";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const node = (name: string, daysAgo: number | null, extra: Partial<GraphNode> = {}) =>
  ({ name, liveAt: daysAgo === null ? null : new Date(NOW - daysAgo * DAY).toISOString(), isCanary: false, ...extra }) as GraphNode;

describe("isNewNode (T-0795)", () => {
  it("is new for 7 days after going live (T-0796)", () => {
    expect(isNewNode(node("a", 0), NOW)).toBe(true);
    expect(isNewNode(node("a", 6.9), NOW)).toBe(true);
    expect(isNewNode(node("a", 7.1), NOW)).toBe(false);
  });
  it("launch content (no live_at) is never new", () => {
    expect(isNewNode(node("a", null), NOW)).toBe(false);
  });
  it("a date in the future is not new", () => {
    expect(isNewNode(node("a", -1), NOW)).toBe(false);
  });
});

describe("newThisWeek (T-0795)", () => {
  it("takes the last 7 days, newest first, without canaries", () => {
    const got = newThisWeek(
      [node("old", 8), node("mid", 3), node("fresh", 1), node("launch", null), node("spy", 0, { isCanary: true })],
      NOW,
    );
    expect(got.map((n) => n.name)).toEqual(["fresh", "mid"]);
  });
  it("caps the list", () => {
    const many = Array.from({ length: 10 }, (_, i) => node(`n${i}`, i / 10));
    expect(newThisWeek(many, NOW)).toHaveLength(NEW_WEEK_MAX);
  });
});
