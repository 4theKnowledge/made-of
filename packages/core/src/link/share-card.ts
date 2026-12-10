/**
 * Link share cards (T-0474): one query-string format for the share
 * button, the public share page (/link/s) and the preview image
 * (/link/og). Same rules as Combine's (src/combine/share-card.ts): built
 * from the query string alone, never the DB or a session, because the page
 * and image are public even in the private beta. Start and goal are shown
 * on the puzzle page anyway; the route the player took is not shared.
 */

import { SHARE_ORIGIN } from "../combine/share-card";

export const LINK_SHARE_PATH = "/link/s";

export type Delta = "closer" | "same" | "further";

export interface LinkShareCard {
  /** Daily day key; empty for free play. */
  day: string;
  /** Daily number (#45); 0 for free play. */
  number: number;
  start: string;
  goal: string;
  moves: number;
  par: number;
  hints: number;
  /** One per move made, in order. */
  squares: Delta[];
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const CODE: Record<Delta, string> = { closer: "g", same: "y", further: "r" };
const DECODE: Record<string, Delta> = { g: "closer", y: "same", r: "further" };
const MAX_SQUARES = 60;

const int = (v: string | null, max: number) => {
  const n = Math.floor(Number(v ?? "0"));
  return Number.isFinite(n) ? Math.max(0, Math.min(max, n)) : 0;
};
const str = (v: string | null, max: number) =>
  (v ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, max);

export function linkShareQuery(c: LinkShareCard): string {
  const q = new URLSearchParams();
  if (c.day) q.set("d", c.day);
  if (c.number) q.set("n", String(c.number));
  q.set("a", c.start);
  q.set("b", c.goal);
  q.set("m", String(c.moves));
  q.set("p", String(c.par));
  if (c.hints) q.set("h", String(c.hints));
  if (c.squares.length) q.set("q", c.squares.slice(0, MAX_SQUARES).map((d) => CODE[d]).join(""));
  return q.toString();
}

export function linkShareUrl(c: LinkShareCard): string {
  return `${SHARE_ORIGIN}${LINK_SHARE_PATH}?${linkShareQuery(c)}`;
}

export function parseLinkShareCard(sp: URLSearchParams): LinkShareCard | null {
  const start = str(sp.get("a"), 40);
  const goal = str(sp.get("b"), 40);
  if (!start || !goal || !sp.has("m")) return null;
  const rawDay = sp.get("d") ?? "";
  return {
    day: DAY_RE.test(rawDay) ? rawDay : "",
    number: int(sp.get("n"), 99_999),
    start,
    goal,
    moves: int(sp.get("m"), 999),
    par: int(sp.get("p"), 99),
    hints: int(sp.get("h"), 99),
    squares: [...(sp.get("q") ?? "")]
      .slice(0, MAX_SQUARES)
      .map((ch) => DECODE[ch])
      .filter((d): d is Delta => Boolean(d)),
  };
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function linkShareTitle(c: LinkShareCard): string {
  return c.day ? `Daily Link #${c.number || "?"}` : "Link · Free play";
}

/** "Flax fibre → molybdenite" */
export function linkShareRoute(c: LinkShareCard): string {
  return `${cap(c.start)} → ${c.goal}`;
}

/** "9 moves · par 7" */
export function linkShareHeadline(c: LinkShareCard): string {
  return `${plural(c.moves, "move")} · par ${c.par}`;
}

/** Secondary line: how it went against par, and hints. */
export function linkShareStats(c: LinkShareCard): string[] {
  const out: string[] = [];
  const over = c.moves - c.par;
  out.push(over <= 0 ? "matched par" : `${over} over par`);
  if (c.hints) out.push(plural(c.hints, "hint"));
  return out;
}

export function linkShareDescription(c: LinkShareCard): string {
  return `${linkShareRoute(c)} in ${plural(c.moves, "move")} (par ${c.par}). Can you beat it?`;
}

export function linkShareSquaresText(c: LinkShareCard): string {
  return c.squares.map((d) => (d === "closer" ? "🟩" : d === "same" ? "🟨" : "🟥")).join("");
}

/** Text for the share sheet / clipboard, without the link. */
export function linkShareText(c: LinkShareCard): string {
  return [
    `Made Of · ${linkShareTitle(c)}`,
    linkShareRoute(c),
    `${linkShareHeadline(c)}${c.hints ? ` · ${plural(c.hints, "hint")}` : ""}`,
    linkShareSquaresText(c),
  ]
    .filter(Boolean)
    .join("\n");
}
