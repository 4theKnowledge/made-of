import { describe, expect, it } from "vitest";
import {
  hasShareResult,
  parseShareCard,
  pickShareParams,
  shareDescription,
  shareHeadline,
  shareQuery,
  shareSquares,
  shareStars,
  shareStats,
  shareTitle,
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
    });
    const card = parseShareCard(p(q))!;
    expect(card.mode).toBe("daily");
    expect(card.coreFound).toBe(8);
    expect(card.turns).toBe(14);
    expect(shareHeadline(card)).toBe("Found all 8 in 14 turns");
    expect(shareStats(card)).toEqual([
      "1,234 points",
      "20 made",
      "best: Bread",
    ]);
    expect(shareSquares(card)).toEqual(Array(8).fill(true));
    expect(shareStars(card)).toEqual([true, false]);
    expect(shareDescription(card)).toBe(
      "Combine · Daily (2026-12-09): Found all 8 in 14 turns. Can you beat it?",
    );
  });

  it("reads a partial daily", () => {
    const card = parseShareCard(p("d=2026-12-09&s=10&cf=3&cs=8&t=1"))!;
    expect(shareHeadline(card)).toBe("Found 3 of 8 in 1 turn");
    expect(shareSquares(card).filter(Boolean)).toHaveLength(3);
  });

  it("ignores old chapter keys (T-0484: chapter-era links dropped)", () => {
    const card = parseShareCard(p("mo=endless&tn=Everyday&s=900&c=1&cn=Wood&cc=5"))!;
    expect(shareSquares(card)).toEqual([]);
    expect(shareStats(card).some((s) => s.startsWith("reached"))).toBe(false);
  });

  it("round-trips an endless missions run", () => {
    const q = shareQuery({
      mode: "endless", themeName: "Everything", score: 8420, made: 64, best: "Bread",
      bestSlug: "bread", level: 5, missions: 14, outOfLives: true,
    });
    const card = parseShareCard(p(q))!;
    expect(card).toMatchObject({ level: 5, missions: 14, outOfLives: true, bestSlug: "bread" });
    expect(shareTitle(card)).toBe("Combine · Endless (Everything)");
    expect(shareHeadline(card)).toBe("8,420 points");
    expect(shareStats(card).slice(0, 4)).toEqual(["level 5", "14 missions", "out of lives", "64 made"]);
    expect(shareSquares(card)).toEqual([]);
  });

  it("drops bad best-item slugs and mission keys on other modes", () => {
    const card = parseShareCard(p("mo=fast&s=1&lv=3&ms=2&ol=1&bi=../../etc"))!;
    expect(card).toMatchObject({ level: 0, missions: 0, outOfLives: false, bestSlug: "" });
  });

  it("reads fast", () => {
    const fast = parseShareCard(p("mo=fast&tn=Everything&s=300&m=4"))!;
    expect(fast.mode).toBe("fast");
    expect(shareTitle(fast)).toBe("Combine · Fast (Everything)");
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
      "Made Of · Combine · Daily (2026-12-09)\n" +
        "🟩🟩🟩🟩🟩🟩⬜⬜ Found 6 of 8 in 20 turns\n" +
        "500 points · 9 made",
    );
  });
});

describe("endless share from a game (T-0484)", () => {
  it("sends level, missions, lives and the best make's slug", async () => {
    const { loadKnowledgeBase } = await import("../../data/load");
    const { toRows } = await import("../../data/rows");
    const { buildSnapshot } = await import("../../graph/snapshot");
    const { buildThemeBundle } = await import("../data");
    const { newGame } = await import("../engine");
    const { endlessShareText } = await import("../share");
    const bundle = buildThemeBundle(buildSnapshot(toRows(loadKnowledgeBase())), "everything");
    const s = newGame("everything", bundle, { seed: 3, size: 6 }).state;
    const made = [...bundle.outputs].slice(0, 5);
    s.found = made;
    s.chapter = 4;
    s.missionsDone = 12;
    s.lives = 0;
    const card = parseShareCard(new URL(endlessShareText(s, bundle).url).searchParams)!;
    expect(card).toMatchObject({ mode: "endless", level: 5, missions: 12, outOfLives: true });
    expect(made.map((id) => bundle.items.get(id)!.slug)).toContain(card.bestSlug);
    expect(shareTitle(card)).toBe("Combine · Endless (Everything)");
  });
});
