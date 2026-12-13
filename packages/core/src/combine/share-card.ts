/**
 * Combine share cards (T-0448): one query-string format shared by the
 * share button (src/combine/share.ts), the public share page
 * (/combine/s), and the OG image (/combine/og).
 *
 * Everything here is built from the query string alone. The share page
 * and image are public even in stealth mode, so they must never read the
 * DB or a session: the card only shows what the sharer chose to send.
 */

/** Public share page. Kept off `/combine` itself so the page is not the
 *  game: link-preview bots and signed-out friends get a card, not a
 *  sign-in redirect. */
export const SHARE_PATH = "/combine/s";
export const SHARE_ORIGIN = "https://madeof.app";

export type ShareMode = "daily" | "endless";

export interface ShareCard {
  mode: ShareMode;
  /** Daily day key (YYYY-MM-DD). Empty for endless. */
  day: string;
  themeName: string;
  score: number;
  made: number;
  best: string;
  found: number;
  longest: number;
  shelf: number;
  /** Daily core list: items found / list size. 0 size = legacy daily. */
  coreFound: number;
  coreSize: number;
  /** Daily bonus row: items found / row size. */
  bonusFound: number;
  bonusSize: number;
  /** Daily turns: at core completion when the core was finished,
   *  otherwise total turns. 0 when unknown. */
  turns: number;
  /** Endless (T-0484): level reached (1-based). 0 when unknown. */
  level: number;
  /** Missions completed. */
  missions: number;
  /** The run ended on lives. */
  outOfLives: boolean;
  /** Best item's slug, drawn as a tile on the card when it resolves to a
   *  live item. Empty when not sent. */
  bestSlug: string;
}

/** Query keys. `/combine` reads `t` (theme) and `m` (mode), so the old
 *  share links that reused them for turns / made confused the board; the
 *  share page has no such clash, but legacy links still carry them. */
const KEYS = [
  "d", "mo", "tn", "s", "m", "b", "f", "lc", "sh",
  "cf", "cs", "bf", "bs", "t", "tg",
  "lv", "ms", "ol", "bi",
] as const;

const clampInt = (v: string | null, max: number): number => {
  const n = Math.floor(Number(v ?? "0"));
  return Number.isFinite(n) ? Math.max(0, Math.min(max, n)) : 0;
};
const clampStr = (v: string | null, max: number): string =>
  (v ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, max);

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

/** True when the params describe a result (vs. a bare /combine visit). */
export function hasShareResult(sp: URLSearchParams): boolean {
  return sp.has("s") && (sp.has("d") || sp.has("mo"));
}

export function parseShareCard(sp: URLSearchParams): ShareCard | null {
  if (!hasShareResult(sp)) return null;
  // Old Fast links (Fast was removed, T-0748) aren't results any more.
  if (!sp.has("d") && sp.get("mo") === "fast") return null;
  const rawDay = sp.get("d") ?? "";
  const day = DAY_RE.test(rawDay) ? rawDay : "";
  const mode: ShareMode = sp.has("d") ? "daily" : "endless";
  if (mode === "daily" && !day) return null;
  const coreSize = clampInt(sp.get("cs"), 24);
  const bonusSize = clampInt(sp.get("bs"), 12);
  return {
    mode,
    day,
    themeName: clampStr(sp.get("tn"), 32),
    score: clampInt(sp.get("s"), 99_999_999),
    made: clampInt(sp.get("m"), 99_999),
    best: clampStr(sp.get("b"), 48),
    found: clampInt(sp.get("f"), 9_999),
    longest: clampInt(sp.get("lc"), 999),
    shelf: clampInt(sp.get("sh"), 9_999),
    coreFound: Math.min(coreSize, clampInt(sp.get("cf"), 24)),
    coreSize,
    bonusFound: Math.min(bonusSize, clampInt(sp.get("bf"), 12)),
    bonusSize,
    turns: clampInt(sp.get("t"), 9_999),
    level: mode === "endless" ? clampInt(sp.get("lv"), 999) : 0,
    missions: mode === "endless" ? clampInt(sp.get("ms"), 9_999) : 0,
    outOfLives: mode === "endless" && sp.get("ol") === "1",
    bestSlug: SLUG_RE.test(sp.get("bi") ?? "") ? (sp.get("bi") as string) : "",
  };
}

/** Serialise a card. Omits zero / empty fields to keep links short. */
export function shareQuery(c: Partial<ShareCard> & { mode: ShareMode; score: number }): string {
  const q = new URLSearchParams();
  if (c.mode === "daily") q.set("d", c.day ?? "");
  else q.set("mo", c.mode);
  if (c.themeName) q.set("tn", c.themeName);
  q.set("s", String(c.score));
  if (c.made) q.set("m", String(c.made));
  if (c.best) q.set("b", c.best);
  if (c.found) q.set("f", String(c.found));
  if (c.longest && c.longest > 1) q.set("lc", String(c.longest));
  if (c.shelf) q.set("sh", String(c.shelf));
  if (c.bestSlug) q.set("bi", c.bestSlug);
  if (c.mode === "endless" && c.level) {
    // Missions endless (T-0484): level + missions replace chapters.
    q.set("lv", String(c.level));
    if (c.missions) q.set("ms", String(c.missions));
    if (c.outOfLives) q.set("ol", "1");
  } else if (c.coreSize) {
    q.set("cf", String(c.coreFound ?? 0));
    q.set("cs", String(c.coreSize));
    if (c.bonusSize) {
      q.set("bf", String(c.bonusFound ?? 0));
      q.set("bs", String(c.bonusSize));
    }
  }
  if (c.turns) q.set("t", String(c.turns));
  return q.toString();
}

export function shareUrl(query: string): string {
  return `${SHARE_ORIGIN}${SHARE_PATH}?${query}`;
}

/** Keep only the share keys (drops anything else a link picked up). */
export function pickShareParams(sp: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams();
  for (const k of KEYS) {
    const v = sp.get(k);
    if (v != null) out.set(k, v);
  }
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Card title: game, mode, then theme or day, e.g.
 *  "Combine · Endless (Everything)", "Combine · Daily (2026-12-09)". */
export function shareTitle(c: ShareCard): string {
  const mode = c.mode === "daily" ? "Daily" : "Endless";
  const detail = c.mode === "daily" ? c.day : c.themeName;
  return `Combine · ${mode}${detail ? ` (${detail})` : ""}`;
}

/** The result in one line. Dailies lead with the core list and turns
 *  (what the leaderboard ranks on); endless leads with points. */
export function shareHeadline(c: ShareCard): string {
  if (c.mode === "daily" && c.coreSize > 0) {
    const all = c.coreFound >= c.coreSize;
    const turns = c.turns ? ` in ${plural(c.turns, "turn")}` : "";
    return all
      ? `Found all ${c.coreSize}${turns}`
      : `Found ${c.coreFound} of ${c.coreSize}${turns}`;
  }
  return `${c.score.toLocaleString("en")} points`;
}

/** Secondary stats, in display order. */
export function shareStats(c: ShareCard): string[] {
  const out: string[] = [];
  if (c.mode === "daily" && c.coreSize > 0) {
    out.push(`${c.score.toLocaleString("en")} points`);
  }
  if (c.level > 0) {
    out.push(`level ${c.level}`);
    if (c.missions) out.push(plural(c.missions, "mission"));
    if (c.outOfLives) out.push("out of lives");
  }
  if (c.made) out.push(`${c.made} made`);
  if (c.best) out.push(`best: ${c.best}`);
  if (c.longest > 1) out.push(`longest chain ×${c.longest}`);
  if (c.found > 0 && !(c.mode === "daily" && c.coreSize > 0)) {
    out.push(plural(c.found, "new discovery", "new discoveries"));
  }
  return out;
}

/** Stars after the squares: the daily bonus row, found or not
 *  (T-0484). Empty when the daily has no bonus row. */
export function shareStars(c: ShareCard): boolean[] {
  if (c.mode !== "daily" || c.coreSize === 0) return [];
  return Array.from({ length: c.bonusSize }, (_, k) => k < c.bonusFound);
}

/** Meta description for link previews. */
export function shareDescription(c: ShareCard): string {
  return `${shareTitle(c)}: ${shareHeadline(c)}. Can you beat it?`;
}

/** Squares for the card and the share text: the daily core list. Endless
 *  has none (it shows the best item's tile instead).
 *  Chapter-era links are no longer supported (T-0484, beta). */
export function shareSquares(c: ShareCard): boolean[] {
  if (c.mode !== "daily" || c.coreSize === 0) return [];
  return Array.from({ length: c.coreSize }, (_, k) => k < c.coreFound);
}
