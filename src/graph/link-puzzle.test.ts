import { describe, expect, it } from "vitest";
import { linkDayFor } from "./link-puzzle";

// 2026-12-10 12:00 UTC: open days are 12-10 (UTC+0) and its neighbours
// that are "today" somewhere (UTC-12 .. UTC+14).
const now = new Date("2026-12-10T12:00:00Z");

describe("linkDayFor (T-0470, T-0452)", () => {
  it("accepts any day that is today somewhere", () => {
    expect(linkDayFor("2026-12-10", now)).toEqual({ ok: true, day: "2026-12-10" });
    expect(linkDayFor("2026-12-11", now)).toEqual({ ok: true, day: "2026-12-11" }); // UTC+14
    expect(linkDayFor("2026-12-09", new Date("2026-12-10T05:00:00Z"))).toEqual({
      ok: true,
      day: "2026-12-09",
    }); // UTC-12
  });

  it("refuses future and past days, and junk", () => {
    expect(linkDayFor("2026-12-25", now).ok).toBe(false);
    expect(linkDayFor("2026-12-12", now).ok).toBe(false);
    expect(linkDayFor("2026-12-01", now).ok).toBe(false);
    expect(linkDayFor("tomorrow", now).ok).toBe(false);
    expect(linkDayFor(20261210, now).ok).toBe(false);
  });

  it("treats a missing day as the UTC day, for old clients", () => {
    expect(linkDayFor(undefined, now)).toEqual({ ok: true, day: "2026-12-10" });
  });
});
