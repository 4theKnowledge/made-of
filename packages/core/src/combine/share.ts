/**
 * Share text and links for Combine. The link points at the public share
 * page (/combine/s) and carries the card in its query string; the
 * format, wording and squares live in ./share-card so the text, the page
 * and the OG image always agree (T-0448).
 */

import type { ThemeBundle } from "./types";
import type { GameState } from "./engine";
import { TIER_VALUE } from "./engine";
import { cap } from "../lib/taxonomy";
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
export function dailyTurns(state: GameState): number {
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
  state: GameState,
  bundle: ThemeBundle,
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
  state: GameState,
  bundle: ThemeBundle,
): SharePayload {
  return dailyShare(dailySummary(dayKey, state, bundle));
}

function modeCard(
  mode: "endless" | "fast",
  state: GameState,
  bundle: ThemeBundle,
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
  state: GameState,
  bundle: ThemeBundle,
): SharePayload {
  return payloadFor(modeCard("endless", state, bundle), null);
}

export function fastShareText(
  state: GameState,
  bundle: ThemeBundle,
): SharePayload {
  return payloadFor(modeCard("fast", state, bundle), null);
}

/** Resolve an item id (uuid) to its display name. Falls back to the input
 *  so legacy stored results that already hold a name still render. */
export function resolveItemName(
  id: string | null | undefined,
  bundle: ThemeBundle,
): string | null {
  if (!id) return null;
  const item = bundle.items.get(id);
  return cap(item?.name ?? id);
}

/** Highest-tier id in `ids` (first wins on ties), or null. */
function highestTier(ids: readonly string[], bundle: ThemeBundle): string | null {
  if (ids.length === 0) return null;
  const sorted = [...ids].sort((a, b) => {
    const ta = bundle.items.get(a)?.tier ?? "M";
    const tb = bundle.items.get(b)?.tier ?? "M";
    return (TIER_VALUE[tb] ?? 2) - (TIER_VALUE[ta] ?? 2);
  });
  return sorted[0];
}

/** The highest-tier item on the shelf (prototype's "top: shelf.slice().sort(...)[0]"). */
function bestShelfId(state: GameState, bundle: ThemeBundle): string | null {
  return highestTier(state.shelf, bundle);
}

/** Highest-tier thing made this run, for runs that shipped nothing. */
function bestFoundId(state: GameState, bundle: ThemeBundle): string | null {
  return highestTier(state.found.filter((id) => bundle.items.has(id)), bundle);
}

function bestShelfItem(state: GameState, bundle: ThemeBundle): string | null {
  return resolveItemName(bestShelfId(state, bundle), bundle);
}

/** Fire the native share sheet if available, else write to clipboard.
 *  Accepts a {title, text, url} payload so the OS share sheet can render
 *  a rich preview; falls back to a flat "text\nurl" string on clipboard. */
export async function shareText(
  payload: SharePayload | string,
): Promise<"shared" | "copied" | "failed"> {
  if (typeof navigator === "undefined") return "failed";
  const p: SharePayload =
    typeof payload === "string"
      ? { title: "Made Of", text: payload, url: "" }
      : payload;
  const nav = navigator as Navigator & {
    share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
    canShare?: (data: { title?: string; text?: string; url?: string }) => boolean;
  };
  if (nav.share) {
    // When a URL is present, share URL-only so iMessage (and most OS share
    // sheets) render a Rich Link preview from our OG card. Including `text`
    // alongside `url` drops iMessage into the compact bubble with no image.
    const data = p.url
      ? { title: p.title, url: p.url }
      : { title: p.title, text: p.text };
    if (!nav.canShare || nav.canShare(data)) {
      try {
        await nav.share(data);
        return "shared";
      } catch {
        // User cancelled or share failed; try clipboard as fallback.
      }
    }
  }
  const flat = p.url ? `${p.text}\n${p.url}` : p.text;
  try {
    await navigator.clipboard.writeText(flat);
    return "copied";
  } catch {
    return "failed";
  }
}
