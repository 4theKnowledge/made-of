/**
 * Share text and links for Combine. Firing the share sheet is platform
 * work and stays with each client (the web's is `shareText` in
 * src/combine/share.ts). The link points at the public share
 * page (/combine/s) and carries the card in its query string; the
 * format, wording and squares live in ./share-card so the text, the page
 * and the OG image always agree (T-0448).
 */

import type { CombineItem, ThemeMeta } from "./types";
import { cap, TIER_VALUE } from "../taxonomy";
import {
  type ShareCard,
  shareHeadline,
  shareQuery,
  shareSquares,
  shareStars,
  shareStats,
  shareTitle,
  shareUrl,
} from "./share-card";

/** The run fields a share reads. The engine's `GameState` and the thin
 *  client's view of it both fit. */
export interface ShareRunState {
  score: number;
  made: number;
  moves: number;
  coreTurns: number | null;
  found: string[];
  longest: number;
  shelf: string[];
  manifest: string[] | null;
  manifestFound: string[];
  bonus: string[] | null;
  bonusFound: string[];
  chapter: number;
  missions: readonly unknown[] | null;
  missionsDone: number;
  lives: number | null;
}

/** The theme name and item views a share reads (a `ThemeBundle` fits). */
export interface ShareCatalog {
  theme: Pick<ThemeMeta, "name">;
  items: ReadonlyMap<string, Pick<CombineItem, "name" | "slug" | "tier">>;
}

export interface SharePayload {
  title: string;
  text: string;
  url: string;
}

/** What a finished daily needs to rebuild its share. Saved as the
 *  `DailyResult` so "Share" works after a reload, without the GameState. */
export interface DailyShareSummary {
  key: string;
  score: number;
  made: number;
  best: string | null;
  found?: number;
  longest?: number;
  shelf?: number;
  coreFound?: number;
  coreSize?: number;
  bonusFound?: number;
  bonusSize?: number;
  turns?: number;
}

/** Turns to show for a daily: at core completion when there is one
 *  (that's what the leaderboard ranks on), else total turns. */
export function dailyTurns(state: ShareRunState): number {
  return state.coreTurns ?? state.moves;
}

function payloadFor(card: ShareCard, emojiLine: string | null): SharePayload {
  const title = `Made Of · ${shareTitle(card)}`;
  const text =
    `${title}\n` +
    (emojiLine ? `${emojiLine} ` : "") +
    `${shareHeadline(card)}\n` +
    shareStats(card).join(" · ");
  return { title, text, url: shareUrl(shareQuery(card)) };
}

const squaresLine = (card: ShareCard) => {
  const sq = shareSquares(card);
  if (!sq.length) return null;
  const stars = shareStars(card);
  const row = sq.map((on) => (on ? "🟩" : "⬜")).join("");
  return stars.length ? `${row} ${stars.map((on) => (on ? "⭐" : "☆")).join("")}` : row;
};

/** Share payload for a parsed card, as the in-game Share button builds
 *  it: dailies add the squares line. Used by /admin/share (T-0484). */
export function cardSharePayload(card: ShareCard): SharePayload {
  return payloadFor(card, card.mode === "daily" ? squaresLine(card) : null);
}

export function dailyShare(r: DailyShareSummary): SharePayload {
  const card: ShareCard = {
    mode: "daily",
    day: r.key,
    themeName: "",
    score: r.score,
    made: r.made,
    best: r.best ?? "",
    found: r.found ?? 0,
    longest: r.longest ?? 0,
    shelf: r.shelf ?? 0,
    coreFound: r.coreFound ?? 0,
    coreSize: r.coreSize ?? 0,
    bonusFound: r.bonusFound ?? 0,
    bonusSize: r.bonusSize ?? 0,
    turns: r.turns ?? 0,
    level: 0,
    missions: 0,
    outOfLives: false,
    bestSlug: "",
  };
  return payloadFor(card, squaresLine(card));
}

export function dailySummary(
  dayKey: string,
  state: ShareRunState,
  bundle: ShareCatalog,
): DailyShareSummary {
  return {
    key: dayKey,
    score: state.score,
    made: state.made,
    best: bestShelfItem(state, bundle),
    found: state.found.length,
    longest: state.longest,
    shelf: state.shelf.length,
    coreFound: state.manifestFound.length,
    coreSize: state.manifest?.length ?? 0,
    bonusFound: state.bonusFound.length,
    bonusSize: state.bonus?.length ?? 0,
    turns: dailyTurns(state),
  };
}

export function dailyShareText(
  dayKey: string,
  state: ShareRunState,
  bundle: ShareCatalog,
): SharePayload {
  return dailyShare(dailySummary(dayKey, state, bundle));
}

function modeCard(
  mode: "endless" | "fast",
  state: ShareRunState,
  bundle: ShareCatalog,
): ShareCard {
  // Missions endless (T-0484): `chapter` is the level, so the card shows
  // level + missions.
  const missions = mode === "endless" && state.missions != null;
  const bestId = bestShelfId(state, bundle) ?? (missions ? bestFoundId(state, bundle) : null);
  return {
    mode,
    day: "",
    themeName: bundle.theme.name,
    score: state.score,
    made: state.made,
    best: resolveItemName(bestId, bundle) ?? "",
    found: state.found.length,
    longest: state.longest,
    shelf: state.shelf.length,
    coreFound: 0,
    coreSize: 0,
    bonusFound: 0,
    bonusSize: 0,
    turns: 0,
    level: missions ? state.chapter + 1 : 0,
    missions: missions ? state.missionsDone : 0,
    outOfLives: missions && state.lives === 0,
    bestSlug: missions && bestId ? bundle.items.get(bestId)?.slug ?? "" : "",
  };
}

export function endlessShareText(
  state: ShareRunState,
  bundle: ShareCatalog,
): SharePayload {
  return payloadFor(modeCard("endless", state, bundle), null);
}

export function fastShareText(
  state: ShareRunState,
  bundle: ShareCatalog,
): SharePayload {
  return payloadFor(modeCard("fast", state, bundle), null);
}

/** Resolve an item id (uuid) to its display name. Falls back to the input
 *  so legacy stored results that already hold a name still render. */
export function resolveItemName(
  id: string | null | undefined,
  bundle: ShareCatalog,
): string | null {
  if (!id) return null;
  const item = bundle.items.get(id);
  return cap(item?.name ?? id);
}

/** Highest-tier id in `ids` (first wins on ties), or null. */
function highestTier(ids: readonly string[], bundle: ShareCatalog): string | null {
  if (ids.length === 0) return null;
  const sorted = [...ids].sort((a, b) => {
    const ta = bundle.items.get(a)?.tier ?? "M";
    const tb = bundle.items.get(b)?.tier ?? "M";
    return (TIER_VALUE[tb] ?? 2) - (TIER_VALUE[ta] ?? 2);
  });
  return sorted[0];
}

/** The highest-tier item on the shelf (prototype's "top: shelf.slice().sort(...)[0]"). */
function bestShelfId(state: ShareRunState, bundle: ShareCatalog): string | null {
  return highestTier(state.shelf, bundle);
}

/** Highest-tier thing made this run, for runs that shipped nothing. */
function bestFoundId(state: ShareRunState, bundle: ShareCatalog): string | null {
  return highestTier(state.found.filter((id) => bundle.items.has(id)), bundle);
}

function bestShelfItem(state: ShareRunState, bundle: ShareCatalog): string | null {
  return resolveItemName(bestShelfId(state, bundle), bundle);
}
