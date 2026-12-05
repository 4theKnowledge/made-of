import { describe, expect, it } from "vitest";
import { dailySeed } from "../rng";
import {
  type DailyPayload,
  dayRange,
  daysBetween,
  lastServedBefore,
  makePayload,
  missingDays,
  nextDay,
  payloadItems,
  prevDay,
  rotationFor,
} from "../daily-schedule";

describe("day math", () => {
  it("nextDay crosses month and year boundaries", () => {
    expect(nextDay("2026-01-31")).toBe("2026-02-01");
    expect(nextDay("2026-12-31")).toBe("2027-01-01");
    expect(nextDay("2024-02-28")).toBe("2024-02-29"); // leap year
    expect(nextDay("2025-02-28")).toBe("2025-03-01");
  });

  it("prevDay crosses month and year boundaries", () => {
    expect(prevDay("2026-02-01")).toBe("2026-01-31");
    expect(prevDay("2027-01-01")).toBe("2026-12-31");
    expect(prevDay("2024-03-01")).toBe("2024-02-29"); // leap year
    expect(prevDay("2025-03-01")).toBe("2025-02-28");
  });

  it("nextDay and prevDay are inverses", () => {
    expect(prevDay(nextDay("2026-11-06"))).toBe("2026-11-06");
    expect(nextDay(prevDay("2026-11-06"))).toBe("2026-11-06");
  });

  it("dayRange produces N consecutive keys", () => {
    expect(dayRange("2026-01-01", 3)).toEqual(["2026-01-01", "2026-01-02", "2026-01-03"]);
  });

  it("daysBetween counts whole days", () => {
    expect(daysBetween("2026-01-01", "2026-01-01")).toBe(0);
    expect(daysBetween("2026-01-01", "2026-01-10")).toBe(9);
    expect(daysBetween("2026-01-10", "2026-01-01")).toBe(-9);
  });
});

describe("makePayload", () => {
  it("seeds from the day key and writes no guests (T-0382)", () => {
    const p = makePayload({ day: "2026-12-07", config: {}, manifest: ["a"], bonus: ["b"] });
    expect(p.seed).toBe(dailySeed("2026-12-07"));
    expect(p.guestOutputIds).toEqual([]);
    expect(p.manifest).toEqual(["a"]);
    expect(p.bonus).toEqual(["b"]);
  });

  it("keeps an explicit seed (per-day edits preserve the row's seed)", () => {
    expect(makePayload({ day: "2026-12-07", config: {}, manifest: [], seed: 42 }).seed).toBe(42);
  });
});

describe("rotation", () => {
  const row = (day: string, manifest: string[], bonus: string[] = []) => ({
    day,
    payload: makePayload({ day, config: {}, manifest, bonus }),
  });

  it("payloadItems covers core and bonus, tolerating legacy rows without bonus", () => {
    const legacy = { ...makePayload({ day: "2026-01-01", config: {}, manifest: ["a"] }) } as DailyPayload;
    delete legacy.bonus;
    expect(payloadItems(legacy)).toEqual(["a"]);
    expect(payloadItems(row("2026-01-01", ["a"], ["b"]).payload)).toEqual(["a", "b"]);
  });

  it("lastServedBefore keeps the most recent day per item, strictly before the cutoff", () => {
    const rows = [row("2026-01-03", ["a"]), row("2026-01-01", ["a", "b"]), row("2026-01-05", ["c"], ["a"])];
    const m = lastServedBefore(rows, "2026-01-05");
    expect(m.get("a")).toBe("2026-01-03");
    expect(m.get("b")).toBe("2026-01-01");
    expect(m.has("c")).toBe(false);
  });

  it("rotationFor turns last-served days into days-ago", () => {
    const r = rotationFor(new Map([["a", "2026-01-03"], ["b", "2026-01-10"]]), "2026-01-10");
    expect(r.get("a")).toBe(7);
    expect(r.has("b")).toBe(false);
  });
});

describe("missingDays", () => {
  it("returns every day in the window without a row, including interior holes", () => {
    const have = ["2026-01-01", "2026-01-02", "2026-01-04"];
    expect(missingDays(have, "2026-01-01", 5)).toEqual(["2026-01-03", "2026-01-05"]);
  });

  it("is empty when the window is full (top-up is idempotent)", () => {
    expect(missingDays(dayRange("2026-01-01", 30), "2026-01-01", 30)).toEqual([]);
  });
});
