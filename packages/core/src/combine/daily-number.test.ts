import { describe, expect, it } from "vitest";
import { dailyDateLabel, dailyNumber, DAILY_EPOCH } from "./daily-number";

describe("dailyNumber", () => {
  it("counts from day #1", () => {
    expect(dailyNumber(DAILY_EPOCH)).toBe(1);
    expect(dailyNumber("2026-10-28")).toBe(2);
    expect(dailyNumber("2026-12-11")).toBe(46);
  });

  it("crosses a clock change and a year end without drift", () => {
    expect(dailyNumber("2026-11-02") - dailyNumber("2026-11-01")).toBe(1);
    expect(dailyNumber("2027-01-01") - dailyNumber("2026-12-31")).toBe(1);
  });
});

describe("dailyDateLabel", () => {
  it("writes weekday, day and month", () => {
    expect(dailyDateLabel("2026-12-11")).toBe("Fri 11 Dec");
    expect(dailyDateLabel("2026-10-27")).toBe("Tue 27 Oct");
  });

  it("passes a bad key through", () => {
    expect(dailyDateLabel("nope")).toBe("nope");
  });
});
