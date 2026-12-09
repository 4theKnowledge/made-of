import { describe, expect, it } from "vitest";
import {
  dayKeyInZone,
  earliestOpenDay,
  isClosedDay,
  isDayKey,
  isFutureDay,
  isOpenDay,
  latestOpenDay,
  openDays,
  resolveClientDay,
  shiftDay,
} from "../daily-window";

const at = (iso: string) => new Date(iso);

describe("open day window", () => {
  it("has two keys around UTC noon", () => {
    // 12:00 UTC: UTC−12 is at 00:00 the same day; UTC+14 is at 02:00 the next.
    expect(openDays(at("2026-12-09T12:00:00Z"))).toEqual(["2026-12-09", "2026-12-10"]);
  });

  it("has three keys between 10:00 and 12:00 UTC", () => {
    // 11:00 UTC: UTC−12 still on the 8th, UTC+14 already on the 10th.
    expect(openDays(at("2026-12-09T11:00:00Z"))).toEqual([
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
    ]);
  });

  it("opens a key at 10:00 UTC the day before", () => {
    expect(isOpenDay("2026-12-10", at("2026-12-09T09:59:59Z"))).toBe(false);
    expect(isOpenDay("2026-12-10", at("2026-12-09T10:00:00Z"))).toBe(true);
  });

  it("closes a key at 12:00 UTC the day after", () => {
    expect(isOpenDay("2026-12-09", at("2026-12-10T11:59:59Z"))).toBe(true);
    expect(isOpenDay("2026-12-09", at("2026-12-10T12:00:00Z"))).toBe(false);
    expect(isClosedDay("2026-12-09", at("2026-12-10T12:00:00Z"))).toBe(true);
  });

  it("always includes the UTC date", () => {
    for (let h = 0; h < 24; h++) {
      const now = at(`2026-12-09T${String(h).padStart(2, "0")}:30:00Z`);
      expect(isOpenDay("2026-12-09", now)).toBe(true);
    }
  });

  it("is about 50 hours long", () => {
    const opens = Date.parse("2026-12-09T10:00:00Z");
    const closes = Date.parse("2026-12-11T12:00:00Z");
    expect((closes - opens) / 3_600_000).toBe(50);
    expect(earliestOpenDay(at("2026-12-11T11:59:00Z"))).toBe("2026-12-10");
    expect(latestOpenDay(at("2026-12-09T10:00:00Z"))).toBe("2026-12-10");
  });

  it("flags days that haven't started anywhere", () => {
    expect(isFutureDay("2026-12-11", at("2026-12-09T12:00:00Z"))).toBe(true);
    expect(isFutureDay("2026-12-10", at("2026-12-09T12:00:00Z"))).toBe(false);
  });
});

describe("resolveClientDay", () => {
  const now = at("2026-12-09T20:00:00Z");
  it("keeps an open key", () => {
    expect(resolveClientDay("2026-12-10", now)).toBe("2026-12-10");
    expect(resolveClientDay("2026-12-09", now)).toBe("2026-12-09");
  });
  it("falls back to the UTC date for closed, future or junk keys", () => {
    expect(resolveClientDay("2026-12-08", now)).toBe("2026-12-09");
    expect(resolveClientDay("2026-12-11", now)).toBe("2026-12-09");
    expect(resolveClientDay("tomorrow", now)).toBe("2026-12-09");
    expect(resolveClientDay(undefined, now)).toBe("2026-12-09");
  });
});

describe("dayKeyInZone", () => {
  const now = at("2026-12-09T23:00:00Z");
  it("uses the zone's calendar date", () => {
    expect(dayKeyInZone(now, "Australia/Sydney")).toBe("2026-12-10"); // 10:00 AEDT
    expect(dayKeyInZone(now, "Pacific/Honolulu")).toBe("2026-12-09"); // 13:00
    expect(dayKeyInZone(now, "Pacific/Kiritimati")).toBe("2026-12-10"); // +14
  });
  it("falls back to UTC", () => {
    expect(dayKeyInZone(now, null)).toBe("2026-12-09");
    expect(dayKeyInZone(now, "Not/AZone")).toBe("2026-12-09");
  });
  it("always lands on an open key", () => {
    const zones = ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kolkata", "America/St_Johns", "UTC"];
    for (let h = 0; h < 48; h++) {
      const t = new Date(Date.parse("2026-12-09T00:00:00Z") + h * 3_600_000);
      for (const z of zones) expect(isOpenDay(dayKeyInZone(t, z), t)).toBe(true);
    }
  });
});

describe("day keys", () => {
  it("rejects impossible dates", () => {
    expect(isDayKey("2026-02-30")).toBe(false);
    expect(isDayKey("2026-12-09")).toBe(true);
  });
  it("shifts across month and year ends", () => {
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2027-03-01", -1)).toBe("2027-02-28");
  });
});
