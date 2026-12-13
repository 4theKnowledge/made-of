/**
 * Share text built from real finished runs (T-0501). Replays the recorded
 * run fixtures, builds the share payload each mode's Share button sends,
 * and checks the link round-trips to the same numbers the run ended on.
 * The card wording itself is covered in share-card.test.ts.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { newGame, type GameState } from "../engine";
import { replayActions } from "../server-engine";
import { shareText } from "../share";
import {
  dailyShareText,
  dailySummary,
  dailyTurns,
  endlessShareText,
  resolveItemName,
} from "@made-of/core/combine/share";
import { parseShareCard, shareTitle } from "@made-of/core/combine/share-card";
import type { ThemeBundle } from "../types";
import { loadBundle, loadFixtures } from "./run-fixtures/format";

const fixtures = loadFixtures();

function finished(name: string): { state: GameState; bundle: ThemeBundle } {
  const f = fixtures.find((x) => x.name === name);
  if (!f) throw new Error(`no fixture ${name}`);
  const bundle = loadBundle(f.bundle);
  const start = newGame(f.start.theme, bundle, f.start).state;
  return { state: replayActions(start, bundle, f.actions).state, bundle };
}

const cardOf = (url: string) => parseShareCard(new URL(url).searchParams)!;

describe("daily share", () => {
  it("summarises the run and round-trips through the link", () => {
    const { state, bundle } = finished("daily-core-and-bonus");
    const s = dailySummary("2026-12-09", state, bundle);
    expect(s).toMatchObject({
      key: "2026-12-09",
      score: state.score,
      made: state.made,
      coreFound: state.manifestFound.length,
      coreSize: state.manifest!.length,
      bonusFound: state.bonusFound.length,
      bonusSize: state.bonus!.length,
      turns: dailyTurns(state),
    });
    expect(s.coreSize).toBeGreaterThan(0);

    const p = dailyShareText("2026-12-09", state, bundle);
    expect(p.title).toBe("Made Of · Combine · Daily (2026-12-09)");
    // Squares line: one green per core item found, stars for the bonus row.
    const squares = p.text.split("\n")[1];
    expect([...squares.matchAll(/🟩/g)].length).toBe(s.coreFound);
    expect([...squares.matchAll(/⭐/g)].length).toBe(s.bonusFound);

    const card = cardOf(p.url);
    expect(card.mode).toBe("daily");
    expect(card.score).toBe(state.score);
    expect(card.coreFound).toBe(s.coreFound);
    expect(card.turns).toBe(s.turns);
  });

  it("ranks turns at core completion, falling back to total moves", () => {
    const { state } = finished("daily-core-and-bonus");
    expect(dailyTurns({ ...state, coreTurns: 7 })).toBe(7);
    expect(dailyTurns({ ...state, coreTurns: null, moves: 31 } as GameState)).toBe(31);
  });
});

describe("endless share", () => {
  it.each(["endless-fresh-a", "endless-to-game-over-a"])("%s leads with points", (name) => {
    const { state, bundle } = finished(name);
    const p = endlessShareText(state, bundle);
    expect(p.title).toBe(`Made Of · Combine · Endless (${bundle.theme.name})`);
    expect(p.text).toContain(`${state.score.toLocaleString("en")} points`);
    const card = cardOf(p.url);
    expect(card.mode).toBe("endless");
    expect(card.score).toBe(state.score);
    expect(card.made).toBe(state.made);
    if (state.missions != null) {
      expect(card.level).toBe(state.chapter + 1);
      expect(card.missions).toBe(state.missionsDone);
      expect(card.outOfLives).toBe(state.lives === 0);
    }
  });

});

describe("endless without missions (T-0748: was covered by Fast)", () => {
  it("carries no level, missions or best slug", () => {
    const { state, bundle } = finished("endless-fresh-a");
    const card = cardOf(endlessShareText({ ...state, missions: null }, bundle).url);
    expect(card).toMatchObject({ mode: "endless", level: 0, missions: 0, outOfLives: false, bestSlug: "" });
    expect(card.score).toBe(state.score);
  });

  it("names nothing when the run has no shelf", () => {
    const { state, bundle } = finished("endless-fresh-a");
    const card = cardOf(endlessShareText({ ...state, missions: null, shelf: [] }, bundle).url);
    expect(card.best).toBe("");
  });
});

describe("resolveItemName", () => {
  it("names ids from the bundle and passes legacy names through", () => {
    const { bundle } = finished("endless-fresh-a");
    const [id, item] = bundle.items.entries().next().value!;
    expect(resolveItemName(id, bundle)?.toLowerCase()).toBe(item.name.toLowerCase());
    expect(resolveItemName("Bread", bundle)).toBe("Bread");
    expect(resolveItemName(null, bundle)).toBeNull();
  });
});

describe("shareText", () => {
  const payload = { title: "Made Of", text: "Found all 8", url: "https://example.test/s?d=1" };

  afterEach(() => vi.unstubAllGlobals());

  it("fails without a browser", async () => {
    vi.stubGlobal("navigator", undefined);
    expect(await shareText(payload)).toBe("failed");
  });

  it("shares the URL alone so the OS renders the rich preview", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { share });
    expect(await shareText(payload)).toBe("shared");
    expect(share).toHaveBeenCalledWith({ title: "Made Of", url: payload.url });
  });

  it("falls back to the clipboard when sharing is refused or cancelled", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", {
      share: vi.fn().mockRejectedValue(new Error("cancelled")),
      clipboard: { writeText },
    });
    expect(await shareText(payload)).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(`${payload.text}\n${payload.url}`);

    vi.stubGlobal("navigator", { share: vi.fn(), canShare: () => false, clipboard: { writeText } });
    expect(await shareText("plain text")).toBe("copied");
    expect(writeText).toHaveBeenLastCalledWith("plain text");
  });

  it("reports failure when the clipboard is blocked too", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    expect(await shareText(payload)).toBe("failed");
  });
});

// Moved from share-card.test.ts when the share modules went to
// packages/core (T-0539): it builds a real game, so it needs the engine.
describe("endless share from a game (T-0484)", () => {
  it("sends level, missions, lives and the best make's slug", async () => {
    const { loadKnowledgeBase } = await import("../../data/load");
    const { toRows } = await import("../../data/rows");
    const { buildSnapshot } = await import("../../graph/snapshot");
    const { buildThemeBundle } = await import("../data");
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
