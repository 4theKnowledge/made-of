import { describe, expect, it } from "vitest";
import { rankRowText, wantsRank } from "./rank-row";

const base = { finish: "saved" as const, anonymous: false, ranked: true, rank: null };

describe("Link rank row (T-0577)", () => {
  it("a guest's anonymous account sees its private rank and a nudge to sign in, never 'on today's leaderboard'", () => {
    const r = rankRowText({ ...base, anonymous: true, rank: { position: 4, total: 31 } });
    expect(r).toEqual({ pos: "#4", label: "of 31 today · sign in to appear on the board", tap: "sign-in" });
    for (const rank of [null, "none"] as const) {
      const t = rankRowText({ ...base, anonymous: true, rank });
      expect(t.tap).toBe("sign-in");
      expect(t.label).not.toContain("leaderboard");
    }
    expect(rankRowText({ ...base, anonymous: true, ranked: false, rank: { position: 1, total: 1 } }).pos).toBe("Sign in");
  });

  it("signed in: the rank, then the board", () => {
    expect(rankRowText({ ...base, rank: { position: 1, total: 2 } })).toEqual({ pos: "#1", label: "of 2 today", tap: "board" });
    expect(rankRowText({ ...base, rank: "none" }).label).toBe("on today’s leaderboard");
    expect(rankRowText(base).label).toBe("ranking");
    expect(rankRowText({ ...base, ranked: false }).label).toBe("unranked: played signed out");
  });

  it("no account, saving and failure", () => {
    expect(rankRowText({ ...base, finish: "guest" }).tap).toBe("sign-in");
    expect(rankRowText({ ...base, finish: "saving" })).toEqual({ pos: "…", label: "saving result", tap: null });
    expect(rankRowText({ ...base, finish: "failed" }).tap).toBe("retry");
  });

  it("asks for a rank only for a saved, ranked solve", () => {
    expect(wantsRank({ finish: "saved", ranked: true })).toBe(true);
    expect(wantsRank({ finish: "saved", ranked: false })).toBe(false);
    expect(wantsRank({ finish: "guest", ranked: true })).toBe(false);
  });
});
