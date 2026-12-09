import { describe, expect, it } from "vitest";
import {
  hasShareResult,
  parseShareCard,
  pickShareParams,
  shareDescription,
  shareHeadline,
  shareQuery,
  shareSquares,
  shareStats,
  shareUrl,
} from "../share-card";
import { dailyShare } from "../share";

const p = (q: string) => new URLSearchParams(q);

describe("share card", () => {
  it("round-trips a daily with a core list and bonus row", () => {
    const q = shareQuery({
      mode: "daily",
      day: "2026-12-09",
      score: 1234,
      made: 20,
      best: "Bread",
      coreFound: 8,
      coreSize: 8,
      bonusFound: 1,
      bonusSize: 2,
      turns: 14,
      chapterName: "Stone",
    });
    const card = parseShareCard(p(q))!;
    expect(card.mode).toBe("daily");
    expect(card.coreFound).toBe(8);
    expect(card.turns).toBe(14);
    // Chapter fields are dropped once there's a core list.
    expect(p(q).has("cn")).toBe(false);
    expect(shareHeadline(card)).toBe("Found all 8 in 14 turns");
    expect(shareStats(card)).toEqual([
      "1/2 bonus",
      "1,234 points",
      "20 made",
      "best: Bread",
    ]);
    expect(shareSquares(card)).toEqual(Array(8).fill(true));
    expect(shareDescription(card)).toBe(
      "Daily Combine · 2026-12-09: Found all 8 in 14 turns. Can you beat it?",
    );
  });

  it("reads a partial daily", () => {
    const card = parseShareCard(p("d=2026-12-09&s=10&cf=3&cs=8&t=1"))!;
    expect(shareHeadline(card)).toBe("Found 3 of 8 in 1 turn");
    expect(shareSquares(card).filter(Boolean)).toHaveLength(3);
  });

  it("reads a legacy daily link as a chapter card", () => {
    // Old links: t = turns, tg = target, no core list.
    const card = parseShareCard(
      p("d=2026-12-01&s=420&c=2&m=7&cn=Iron&cc=6&b=Knife&t=12&tg=0"),
    )!;
    expect(card.coreSize).toBe(0);
    expect(shareHeadline(card)).toBe("420 points");
    expect(shareStats(card)).toContain("reached Iron");
    expect(shareSquares(card)).toEqual([true, true, true, false, false, false]);
  });

  it("reads endless and fast", () => {
    const endless = parseShareCard(p("mo=endless&tn=Everyday&s=900&c=1&cn=Wood&cc=5"))!;
    expect(endless.mode).toBe("endless");
    expect(endless.themeName).toBe("Everyday");
    expect(shareSquares(endless)).toHaveLength(5);
    const fast = parseShareCard(p("mo=fast&s=300&m=4"))!;
    expect(fast.mode).toBe("fast");
    expect(shareSquares(fast)).toEqual([]);
    expect(shareHeadline(fast)).toBe("300 points");
  });

  it("rejects links that aren't results and clamps junk", () => {
    expect(hasShareResult(p("m=daily"))).toBe(false);
    expect(parseShareCard(p("t=everyday"))).toBeNull();
    expect(parseShareCard(p("d=not-a-day&s=1"))).toBeNull();
    const card = parseShareCard(p("mo=endless&s=-5&cf=99&cs=999&b=" + "x".repeat(200)))!;
    expect(card.score).toBe(0);
    expect(card.coreSize).toBe(24);
    expect(card.best).toHaveLength(48);
  });

  it("keeps only share keys", () => {
    expect(pickShareParams(p("d=2026-12-09&s=1&utm_source=x&next=/evil")).toString()).toBe(
      "d=2026-12-09&s=1",
    );
  });

  it("builds the share link and text for a finished daily", () => {
    const share = dailyShare({
      key: "2026-12-09",
      score: 500,
      made: 9,
      chapter: 0,
      chapterName: "Stone",
      chapterCount: 6,
      best: null,
      coreFound: 6,
      coreSize: 8,
      turns: 20,
    });
    expect(share.url).toBe(
      shareUrl("d=2026-12-09&s=500&m=9&cf=6&cs=8&t=20"),
    );
    expect(share.url.startsWith("https://madeof.app/combine/s?")).toBe(true);
    expect(share.text).toBe(
      "Made Of · Daily Combine · 2026-12-09\n" +
        "🟩🟩🟩🟩🟩🟩⬜⬜ Found 6 of 8 in 20 turns\n" +
        "500 points · 9 made",
    );
  });
});
