import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { combineSection, linkSection, renderDailyReminder, type DailyGameSection } from "./daily-email";

const combine = combineSection({
  coreCount: 2,
  bonusCount: 2,
  imageUrl: "https://madeof.app/combine/daily-card/2026-12-10.png",
  playUrl: "https://madeof.app/combine?m=daily&src=email",
});

const base = {
  day: "2026-12-10",
  hoursLeft: 17,
  settingsUrl: "https://madeof.app/account#notifications",
  unsubscribeUrl: "https://madeof.app/notifications/unsubscribe?t=x",
};

const link: DailyGameSection = {
  key: "link",
  title: "Daily Link",
  lead: "Connect two things <in> as few steps as you can.",
  playUrl: "https://madeof.app/link?src=email",
  cta: "Play Daily Link",
};

describe("combineSection", () => {
  it("counts core and bonus without naming items", () => {
    expect(combine.lead).toBe("2 things to make, plus 2 bonus. Fewest turns wins.");
    expect(combineSection({ ...combine, coreCount: 5, bonusCount: 0, imageUrl: "x", playUrl: "y" }).lead).toBe(
      "5 things to make. Fewest turns wins.",
    );
  });
});

describe("linkSection (T-0477)", () => {
  it("names start, goal and par, never the route", () => {
    const l = linkSection({ start: "flax fibre", goal: "molybdenite", par: 7, playUrl: "https://madeof.app/link?src=email" });
    expect(l.lead).toBe("Flax fibre to molybdenite, one link at a time. Par is 7. Fewest moves wins.");
    expect(l.cta).toBe("Play Daily Link");
    expect(l.imageUrl).toBeUndefined();
  });
});

describe("renderDailyReminder", () => {
  it("uses singular copy for one game", () => {
    const m = renderDailyReminder({ ...base, games: [combine] });
    expect(m.subject).toBe("Today's daily is waiting · 17 hours left");
    expect(m.html).toContain("Today&rsquo;s daily is waiting.");
    expect(m.html).toContain("Daily Combine &rarr;");
    expect(m.html).toContain('alt="Today\'s 2 items to find"');
    expect(m.text).toContain("Play Daily Combine: https://madeof.app/combine?m=daily&src=email");
  });

  it("gives each game its own box and pluralises for several", () => {
    const m = renderDailyReminder({ ...base, hoursLeft: 1, games: [combine, link] });
    expect(m.subject).toBe("Today's dailies are waiting · under an hour left");
    expect(m.html).toContain("Today's puzzles end in under an hour.");
    expect(m.html.match(/>Play Daily (Combine|Link)</g)).toHaveLength(2);
    expect(m.html).toContain('href="https://madeof.app/link?src=email"');
    // Escaped, and a game without an image renders no <img>.
    expect(m.html).toContain("Connect two things &lt;in&gt;");
    expect(m.html.match(/<img /g)).toHaveLength(1);
  });

  it("refuses an email with no games", () => {
    expect(() => renderDailyReminder({ ...base, games: [] })).toThrow();
  });
});
