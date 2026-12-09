import { describe, expect, it } from "vitest";
import { hoursLeftToday, isValidTimeZone, localMinutes, reminderDue } from "./timing";

const at = (iso: string) => new Date(iso);

describe("localMinutes", () => {
  it("reads the zone's wall clock", () => {
    // 02:30 UTC = 10:30 in Perth (UTC+8, no daylight saving).
    expect(localMinutes(at("2026-12-09T02:30:00Z"), "Australia/Perth")).toBe(10 * 60 + 30);
  });
  it("falls back to UTC for missing or unknown zones", () => {
    expect(localMinutes(at("2026-12-09T02:30:00Z"), null)).toBe(2 * 60 + 30);
    expect(localMinutes(at("2026-12-09T02:30:00Z"), "Not/AZone")).toBe(2 * 60 + 30);
  });
});

describe("reminderDue", () => {
  const perth = "Australia/Perth";
  it("is due from 10:00 to 12:59 local", () => {
    expect(reminderDue({ now: at("2026-12-09T02:00:00Z"), timeZone: perth })).toEqual({ due: true });
    expect(reminderDue({ now: at("2026-12-09T04:59:00Z"), timeZone: perth })).toEqual({ due: true });
  });
  it("is not due before 10:00", () => {
    expect(reminderDue({ now: at("2026-12-09T01:59:00Z"), timeZone: perth })).toEqual({
      due: false,
      reason: "before",
    });
  });
  it("is not due from 13:00", () => {
    expect(reminderDue({ now: at("2026-12-09T05:00:00Z"), timeZone: perth })).toEqual({
      due: false,
      reason: "after",
    });
  });
  it("follows daylight saving", () => {
    // Sydney is UTC+11 in December: 10:00 local = 23:00 UTC the day before.
    expect(reminderDue({ now: at("2026-12-08T23:00:00Z"), timeZone: "Australia/Sydney" }).due).toBe(true);
    expect(reminderDue({ now: at("2026-12-09T00:00:00Z"), timeZone: "Australia/Sydney" }).due).toBe(true);
  });
  it("treats no zone as UTC", () => {
    expect(reminderDue({ now: at("2026-12-09T10:00:00Z"), timeZone: null }).due).toBe(true);
    expect(reminderDue({ now: at("2026-12-09T09:00:00Z"), timeZone: null }).due).toBe(false);
  });
  it("is due in exactly three hourly cron runs a day", () => {
    for (const tz of ["Australia/Perth", "Asia/Kolkata", "America/New_York", "Pacific/Kiritimati"]) {
      let due = 0;
      for (let h = 0; h < 24; h++) {
        const now = new Date(Date.parse("2026-12-09T00:00:00Z") + h * 3_600_000);
        if (reminderDue({ now, timeZone: tz }).due) due++;
      }
      expect(due).toBe(3);
    }
  });
});

describe("hoursLeftToday", () => {
  it("counts whole hours to local midnight", () => {
    expect(hoursLeftToday(at("2026-12-09T02:00:00Z"), "Australia/Perth")).toBe(14);
    expect(hoursLeftToday(at("2026-12-09T02:30:00Z"), "Australia/Perth")).toBe(13);
  });
});

describe("isValidTimeZone", () => {
  it("accepts IANA names and rejects junk", () => {
    expect(isValidTimeZone("Australia/Perth")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
  });
});
