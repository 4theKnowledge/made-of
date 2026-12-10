import { describe, expect, it } from "vitest";
import {
  linkShareDescription,
  linkShareQuery,
  linkShareStats,
  linkShareText,
  linkShareUrl,
  parseLinkShareCard,
  type LinkShareCard,
} from "./share-card";

const card: LinkShareCard = {
  day: "2026-12-10",
  number: 45,
  start: "flax fibre",
  goal: "molybdenite",
  moves: 9,
  par: 7,
  hints: 1,
  squares: ["closer", "further", "closer", "same", "closer", "closer", "closer", "closer", "closer"],
};

describe("Link share card (T-0474)", () => {
  it("round-trips through the query string", () => {
    const back = parseLinkShareCard(new URLSearchParams(linkShareQuery(card)));
    expect(back).toEqual(card);
  });

  it("points at the public share page", () => {
    expect(linkShareUrl(card).startsWith("https://madeof.app/link/s?")).toBe(true);
  });

  it("writes the text and stats", () => {
    expect(linkShareText(card)).toBe(
      "Made Of · Daily Link #45\nFlax fibre → molybdenite\n9 moves · par 7 · 1 hint\n🟩🟥🟩🟨🟩🟩🟩🟩🟩",
    );
    expect(linkShareStats(card)).toEqual(["2 over par", "1 hint"]);
    expect(linkShareStats({ ...card, moves: 7, hints: 0 })).toEqual(["matched par"]);
    expect(linkShareDescription(card)).toBe(
      "Flax fibre → molybdenite in 9 moves (par 7). Can you beat it?",
    );
  });

  it("rejects incomplete links and clamps junk", () => {
    expect(parseLinkShareCard(new URLSearchParams("a=x&b=y"))).toBeNull();
    const c = parseLinkShareCard(
      new URLSearchParams(`a=${"z".repeat(90)}&b=y&m=-3&p=9999&q=gxxr&d=nope`),
    )!;
    expect(c.start).toHaveLength(40);
    expect(c.moves).toBe(0);
    expect(c.par).toBe(99);
    expect(c.squares).toEqual(["closer", "further"]);
    expect(c.day).toBe("");
  });
});
