/**
 * Combine looks (T-0797, T-0799): how tiles are drawn in the game, picked per
 * device in the Look sheet. Cosmetic only: nothing here touches the engine,
 * scoring or what is dealt.
 *
 * A look tells the six tiers apart in one of three ways: by the tile's fill
 * (Classic), by a tier-coloured accent on a shared fill (Neon: outline,
 * pictogram lines, name and glow), or by a coloured mark on a shared fill
 * (Blueprint's corner tab, Newsprint's top band). tierStyle() resolves any of
 * them to the same handful of colours, so callers never branch on the look.
 *
 * looks.test.ts holds every look to two rules: the name is readable on every
 * tier (contrast >= 4.5) and the tiers' telling colours stay apart.
 */

export type LookTier = "F" | "N" | "M" | "C" | "P" | "S";
export const LOOK_TIERS: readonly LookTier[] = ["F", "N", "M", "C", "P", "S"];

export type LookPattern = "grid" | "dots" | "dither" | "scanlines" | "mosaic";

/** How a look moves on the board (T-0798). Classic's values are today's board. */
export interface LookFx {
  /** A tile landing: drop (today), bounce (overshoot), snap (stepped), float (fade and settle). */
  place: "drop" | "bounce" | "snap" | "float";
  /** A discovery's extra burst: none (today), confetti, sparkle or pixels. */
  burst: "none" | "confetti" | "sparkle" | "pixels";
  /** The discovery halo's colour: ink (today) or the tile's tier colour. */
  halo: "ink" | "tier";
  /** A tile crumbling away: crumble (today), peel (a sticker lifting off) or glitch. */
  crumble: "crumble" | "peel" | "glitch";
  /** A foil sheen sweeps each tile in turn. */
  shimmer: boolean;
}

export const CLASSIC_FX: LookFx = { place: "drop", burst: "none", halo: "ink", crumble: "crumble", shimmer: false };

export interface TileLook {
  id: LookId;
  name: string;
  /** One line for the picker. */
  tag: string;
  /** Tile fill per tier. */
  fill: Record<LookTier, string>;
  /** Border, shadow, name and pictogram lines, unless `accent` gives a tier its own. */
  ink: string;
  /** Per-tier ink for border, pictogram lines and name (Neon). */
  accent?: Record<LookTier, string>;
  /** With `accent`: a soft glow in the accent instead of a hard shadow. */
  glow?: boolean;
  /** A two-stop gradient over the fill per tier, top-left to bottom-right (Holo). */
  gradient?: Record<LookTier, readonly [string, string]>;
  /** A glossy highlight in the top-left corner (Candy, Stained glass, Holo). */
  gloss?: boolean;
  /** The tile is a jigsaw piece, not a box (Puzzle): knobs and sockets on its edges. */
  shape?: "jigsaw";
  /** Studs standing on the top edge, seen from the side (Toy bricks). */
  studs?: boolean;
  /**
   * How touching tiles on the board join (T-0808): `stack` bricks hide the studs under a brick
   * and share one line with touching bricks, like a wall; `lead` makes touching tiles share one
   * line, so they read as one window, one block or (Puzzle) an assembled puzzle; `link`
   * lays a glowing tube across each gap, half in each tile's colour.
   */
  join?: "stack" | "lead" | "link";
  /** With `join`: the shared line's width where two tiles meet (T-0811); the border if left out. */
  seam?: number;
  /** Border colour for every tier, instead of the ink (Stickers' white die-cut edge). */
  edge?: string;
  /** A soft drop shadow instead of a hard one. */
  soft?: boolean;
  /** Tilt each tile up to this many degrees either way, fixed per item (Stickers). */
  tilt?: number;
  /** A tier-coloured mark on the tile: a corner tab or a band across the top. */
  mark?: { shape: "tab" | "band"; color: Record<LookTier, string> };
  /** The pictogram's body fill ("#fff" in Classic); "none" draws outlines only. */
  paper?: string;
  /** A faint pattern over the fill, in `patternInk`. */
  pattern?: LookPattern;
  patternInk?: string;
  /** Names in mono capitals. */
  mono?: boolean;
  /** How it moves; anything left out is Classic's. */
  fx?: Partial<LookFx>;
  /** Border width, pt. */
  border: number;
  /** Dashed border. */
  dashed?: boolean;
  /** Corner radius, pt. */
  radius: number;
  /** Hard shadow offset, pt (0 for none). */
  shadow: number;
}

export const LOOK_IDS = [
  "classic",
  "neon",
  "blueprint",
  "newsprint",
  "pixel",
  "candy",
  "stickers",
  "terminal",
  "stained-glass",
  "toy-bricks",
  "puzzle",
  "holo",
  "chalkboard",
  "botanical",
  "soft",
  "bold",
  "retro",
] as const;
export type LookId = (typeof LOOK_IDS)[number];

const all = (c: string): Record<LookTier, string> => ({ F: c, N: c, M: c, C: c, P: c, S: c });

/** Today's tiles, exactly (constants/theme.ts TierFill and TileInk). */
const CLASSIC: TileLook = {
  id: "classic",
  name: "Classic",
  tag: "Pastels with ink lines",
  fill: { F: "#C9B8F5", N: "#B5DDA4", M: "#F5C96B", C: "#9ED9D5", P: "#F4A38C", S: "#A9B8E8" },
  ink: "#111417",
  border: 1.5,
  radius: 3,
  shadow: 2,
};

export const LOOKS: readonly TileLook[] = [
  CLASSIC,
  {
    id: "neon",
    name: "Neon",
    tag: "Glowing lines on black",
    fill: all("#12141A"),
    ink: "#12141A",
    accent: { F: "#C49BFF", N: "#6BF08A", M: "#FFD84A", C: "#3FE3F0", P: "#FF7E8E", S: "#8AAEFF" },
    glow: true,
    paper: "#12141A",
    fx: { halo: "tier", burst: "sparkle", crumble: "glitch" },
    join: "link",
    border: 1.5,
    radius: 7,
    shadow: 0,
  },
  {
    id: "blueprint",
    name: "Blueprint",
    tag: "White drawings on a grid",
    fill: all("#1F4C8F"),
    ink: "#EEF4FF",
    mark: { shape: "tab", color: { F: "#C9B8F5", N: "#B5DDA4", M: "#F5C96B", C: "#9ED9D5", P: "#F4A38C", S: "#E8EEFF" } },
    paper: "none",
    pattern: "grid",
    patternInk: "rgba(238,244,255,0.16)",
    mono: true,
    fx: { place: "snap" },
    border: 1,
    dashed: true,
    radius: 2,
    shadow: 0,
  },
  {
    id: "newsprint",
    name: "Newsprint",
    tag: "Black ink and halftone",
    fill: all("#F1EADB"),
    ink: "#1A1A1A",
    mark: { shape: "band", color: { F: "#7A4FC9", N: "#3D8A2E", M: "#D99A0B", C: "#1C8C95", P: "#C8442F", S: "#3C5FB0" } },
    paper: "#F1EADB",
    pattern: "dots",
    patternInk: "rgba(26,26,26,0.10)",
    mono: true,
    fx: { place: "snap" },
    border: 1.5,
    radius: 0,
    shadow: 2,
  },
  {
    id: "pixel",
    name: "Pixel",
    tag: "Chunky 8-bit brights",
    fill: { F: "#B68CFF", N: "#7FE36C", M: "#FFD33F", C: "#4FDCE3", P: "#FF8D6E", S: "#88A6FF" },
    ink: "#000000",
    pattern: "dither",
    patternInk: "rgba(0,0,0,0.10)",
    mono: true,
    fx: { place: "snap", burst: "pixels", crumble: "glitch" },
    join: "lead",
    border: 3,
    radius: 0,
    shadow: 4,
  },
  {
    id: "candy",
    name: "Candy",
    tag: "Sweet, shiny and round",
    fill: { F: "#E9B8FF", N: "#A6F0C4", M: "#FFEF86", C: "#9FE9FF", P: "#FFB0C8", S: "#C6C0FF" },
    ink: "#3B1240",
    gloss: true,
    fx: { place: "bounce", burst: "confetti", halo: "tier" },
    border: 2,
    radius: 12,
    shadow: 3,
  },
  {
    id: "stickers",
    name: "Stickers",
    tag: "Die-cut and stuck on",
    fill: { F: "#C7A6FF", N: "#9BE58A", M: "#FFD45C", C: "#7FDDE0", P: "#FF9F86", S: "#9FB4FF" },
    ink: "#111417",
    edge: "#FFFFFF",
    soft: true,
    tilt: 4,
    fx: { place: "bounce", burst: "confetti", crumble: "peel" },
    border: 3,
    radius: 9,
    shadow: 0,
  },
  {
    id: "terminal",
    name: "Terminal",
    tag: "Phosphor on a dark screen",
    fill: all("#0A0F0B"),
    ink: "#0A0F0B",
    accent: { F: "#D2A8FF", N: "#5CFF7A", M: "#FFB43D", C: "#4FE3FF", P: "#FF6E6E", S: "#E6F2E6" },
    glow: true,
    paper: "#0A0F0B",
    pattern: "scanlines",
    patternInk: "rgba(255,255,255,0.06)",
    mono: true,
    fx: { place: "snap", burst: "pixels", halo: "tier", crumble: "glitch" },
    border: 1,
    radius: 0,
    shadow: 0,
  },
  {
    id: "stained-glass",
    name: "Stained glass",
    tag: "A chapel mosaic in lead",
    fill: { F: "#B48CE8", N: "#7CCB78", M: "#F2C04A", C: "#5EC7C9", P: "#EE7F6C", S: "#7E9BE8" },
    ink: "#0D0D0D",
    gloss: true,
    pattern: "mosaic",
    fx: { place: "float", burst: "sparkle", halo: "tier" },
    join: "lead",
    // Touching windows share a thin lead, like the panes inside one (T-0811).
    seam: 1,
    border: 3.5,
    radius: 2,
    shadow: 0,
  },
  {
    id: "toy-bricks",
    name: "Toy bricks",
    tag: "Snap-together plastic",
    fill: { F: "#B48CF2", N: "#5FCB4E", M: "#FFC928", C: "#3FC6D6", P: "#FF7552", S: "#6E93F2" },
    ink: "#141414",
    studs: true,
    fx: { place: "bounce", burst: "confetti" },
    join: "stack",
    border: 1.5,
    radius: 3,
    shadow: 2,
  },
  {
    id: "puzzle",
    name: "Puzzle",
    tag: "Interlocking jigsaw pieces",
    fill: { F: "#C3A3F0", N: "#A9D98E", M: "#F6C760", C: "#8FD3D0", P: "#F39C85", S: "#9FB3EC" },
    ink: "#1E1A16",
    shape: "jigsaw",
    fx: { place: "snap" },
    join: "lead",
    border: 1.5,
    radius: 0,
    shadow: 2,
  },
  {
    id: "holo",
    name: "Holo",
    tag: "Pearly rainbow foil",
    fill: { F: "#E3C8FF", N: "#C9F5D2", M: "#FFF0B8", C: "#BDF1F2", P: "#FFC9D2", S: "#C2CCFF" },
    gradient: {
      F: ["#E3C8FF", "#FFD1EC"],
      N: ["#C9F5D2", "#D4F0FF"],
      M: ["#FFF0B8", "#FFD3C2"],
      C: ["#BDF1F2", "#D9D2FF"],
      P: ["#FFC9D2", "#FFE9B8"],
      S: ["#C2CCFF", "#E8C9FF"],
    },
    ink: "#2B2440",
    gloss: true,
    soft: true,
    fx: { place: "float", burst: "sparkle", halo: "tier", shimmer: true },
    border: 1.5,
    radius: 6,
    shadow: 0,
  },
  {
    id: "chalkboard",
    name: "Chalkboard",
    tag: "Soft chalk on slate",
    fill: all("#2E3D36"),
    ink: "#2E3D36",
    accent: { F: "#D9C4FF", N: "#C4F0B0", M: "#FFE69C", C: "#AEEBE8", P: "#FFBFAA", S: "#BFD0FF" },
    paper: "#2E3D36",
    pattern: "dots",
    patternInk: "rgba(255,255,255,0.07)",
    fx: { place: "float", halo: "tier" },
    border: 1.5,
    radius: 4,
    shadow: 0,
  },
  {
    id: "botanical",
    name: "Botanical",
    tag: "Sage, moss and terracotta",
    fill: { F: "#DEC4E4", N: "#B4CBA0", M: "#E8D29C", C: "#A4C9BF", P: "#E3A88C", S: "#ADBEDC" },
    ink: "#2F3A2C",
    fx: { place: "float" },
    border: 1,
    radius: 6,
    shadow: 0,
  },
  {
    id: "soft",
    name: "Soft",
    tag: "Pale and rounded",
    fill: { F: "#E6D2FA", N: "#D6EDCB", M: "#FBE3AE", C: "#CBECE8", P: "#FAD0C3", S: "#C9D9F7" },
    ink: "#2A2E35",
    fx: { place: "float" },
    border: 1,
    radius: 9,
    shadow: 0,
  },
  {
    id: "bold",
    name: "Bold",
    tag: "Bright, heavy outlines",
    fill: { F: "#B39BF7", N: "#8FD47A", M: "#FFC23D", C: "#5FD0C8", P: "#FF8A6B", S: "#8AA2F2" },
    ink: "#0B0D10",
    fx: { place: "bounce" },
    border: 2.5,
    radius: 2,
    shadow: 3,
  },
  {
    id: "retro",
    name: "Retro",
    tag: "Muted print colours",
    fill: { F: "#B9A7DA", N: "#A7C796", M: "#E6BE6E", C: "#8FC4BE", P: "#E09A86", S: "#9DAED8" },
    ink: "#2A2119",
    fx: { place: "snap" },
    border: 2,
    radius: 0,
    shadow: 3,
  },
];

/** The look for a saved id; Classic for anything unknown. */
export function lookFor(id: string | null | undefined): TileLook {
  return LOOKS.find((l) => l.id === id) ?? CLASSIC;
}

/** One tier in one look, resolved. */
export interface TierStyle {
  fill: string;
  /** Name and pictogram lines. */
  ink: string;
  /** Border colour. */
  edge: string;
  /** Pictogram body fill. */
  paper: string;
  /** CSS box-shadow, or "none". */
  shadow: string;
  /** The colour that tells this tier apart (fill, accent or mark): chain lines, the picker. */
  signature: string;
}

export function tierStyle(look: TileLook, tier: LookTier, lift = 0): TierStyle {
  const ink = look.accent?.[tier] ?? look.ink;
  const s = look.shadow + lift;
  const shadow = look.glow
    ? `0 0 ${8 + lift * 2}px ${ink}`
    : look.soft
      ? `0 ${2 + lift}px ${4 + lift * 2}px rgba(0,0,0,0.3)`
      : s > 0
        ? `${s}px ${s}px 0 ${look.ink}`
        : "none";
  return {
    fill: look.fill[tier],
    ink,
    edge: look.edge ?? ink,
    paper: look.paper ?? "#fff",
    shadow,
    signature: look.mark?.color[tier] ?? look.accent?.[tier] ?? look.fill[tier],
  };
}

/** A tile's tilt in degrees in this look: fixed per item (a hash of its slug), so it never wobbles. */
export function tiltFor(look: TileLook, slug: string): number {
  if (!look.tilt) return 0;
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) h = Math.imul(h ^ slug.charCodeAt(i), 16777619);
  return Math.round((((h >>> 0) % 1000) / 999 * 2 - 1) * look.tilt * 10) / 10;
}

/** A look's movement, Classic's for anything it leaves out. */
export function lookFx(look: TileLook): LookFx {
  return { ...CLASSIC_FX, ...look.fx };
}

/** Each tier's telling colour in a look, in tier order (confetti). */
export function lookPalette(look: TileLook): string[] {
  return LOOK_TIERS.map((t) => tierStyle(look, t).signature);
}

/** A stable 0..1 phase per item, so animations that take turns don't move in step. */
export function phaseFor(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) h = Math.imul(h ^ slug.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

/** A pane of a mosaic: its corners in a 100 x 100 box, and which of the five shades it takes. */
export interface MosaicPane {
  points: [number, number][];
  shade: number;
}

const panesCache = new Map<number, MosaicPane[]>();

/**
 * Stained glass's panes (T-0804): a 4 x 4 grid whose inner corners are jittered, so the
 * panes are irregular but always tile the box with no gaps. Fixed for a seed (an item's
 * phaseFor), so a tile never changes and tiles differ from each other.
 */
export function mosaicPanes(seed = 0): MosaicPane[] {
  const key = Math.round(seed * 1000);
  const hit = panesCache.get(key);
  if (hit) return hit;
  let h = (key + 1) * 2654435761;
  const rnd = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const N = 4;
  const step = 100 / N;
  const corner: [number, number][][] = [];
  for (let r = 0; r <= N; r++) {
    corner.push([]);
    for (let c = 0; c <= N; c++) {
      const edgeX = c === 0 || c === N;
      const edgeY = r === 0 || r === N;
      corner[r].push([c * step + (edgeX ? 0 : (rnd() - 0.5) * step * 0.7), r * step + (edgeY ? 0 : (rnd() - 0.5) * step * 0.7)]);
    }
  }
  const panes: MosaicPane[] = [];
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++)
      panes.push({ points: [corner[r][c], corner[r][c + 1], corner[r + 1][c + 1], corner[r + 1][c]], shade: Math.floor(rnd() * 5) });
  panesCache.set(key, panes);
  return panes;
}

const mix = (hex: string, to: number, by: number): string => {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c + (to - c) * by));
  return `#${ch.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
};

/**
 * The lead between a mosaic's panes: a deep shade of the tier colour, not the ink, so the
 * black name and pictogram stand out from the joins (the tile's border stays ink, the frame).
 */
export function mosaicLead(fill: string): string {
  return mix(fill, 0, 0.45);
}

/** Five shades of a tier colour for the mosaic, darkest to lightest; the fill is the middle one. */
export function mosaicShades(fill: string): string[] {
  return [mix(fill, 0, 0.14), mix(fill, 0, 0.07), fill.toLowerCase(), mix(fill, 255, 0.2), mix(fill, 255, 0.38)];
}

/** A jigsaw edge: 1 a knob out, -1 a socket in, 0 flat. Order: top, right, bottom, left. */
export type JigsawEdges = readonly [number, number, number, number];

/** How deep a knob reaches past the piece's box, as a share of its size. */
export const JIGSAW_DEPTH = 0.2;

/**
 * A piece's edges for its square's parity (T-0806): parity 0 has knobs left and right and
 * sockets top and bottom, parity 1 the reverse. Neighbouring squares have opposite parity,
 * so wherever two pieces meet, a knob meets a socket.
 */
/**
 * How tall a brick's studs stand above its body (T-0809), in pt, for a tile of `size`; 0 for a
 * look without studs. The studs sit inside the tile's square, over a body shortened by this.
 */
export function studHeight(look: TileLook, size: number): number {
  return look.studs ? Math.max(3, Math.round(size * 0.09)) : 0;
}

/**
 * The tile size that fits a slot of `slot` (T-0809): a jigsaw piece's knobs reach past its box
 * on every side, so off the board (tray, hold, previews) a piece is drawn smaller to keep
 * its knobs inside the slot. Every other look fills the slot.
 */
export function fitSize(look: TileLook, slot: number): number {
  return look.shape === "jigsaw" ? Math.floor(slot / (1 + 2 * JIGSAW_DEPTH)) : slot;
}

export function jigsawEdges(piece: number, flat = 0): JigsawEdges {
  const e = piece % 2 ? [1, -1, 1, -1] : [-1, 1, -1, 1];
  // `flat`: a side mask (T-0808), the board's edge, where a piece has a straight side like a real frame piece.
  return [flat & 1 ? 0 : e[0], flat & 2 ? 0 : e[1], flat & 4 ? 0 : e[2], flat & 8 ? 0 : e[3]];
}

/* ---------- neighbours on the board (T-0808) ---------- */

/** Side bits, in the jigsaw edges' order: top, right, bottom, left. */
export const SIDE_N = 1;
export const SIDE_E = 2;
export const SIDE_S = 4;
export const SIDE_W = 8;

/** Which sides of square `i` on an `n`-wide board have a tile next to them. */
export function neighbourMask(board: readonly (string | null)[], n: number, i: number): number {
  const r = Math.floor(i / n);
  const c = i % n;
  const at = (j: number) => j >= 0 && j < board.length && board[j] != null;
  return (
    (r > 0 && at(i - n) ? SIDE_N : 0) |
    (c < n - 1 && at(i + 1) ? SIDE_E : 0) |
    (at(i + n) ? SIDE_S : 0) |
    (c > 0 && at(i - 1) ? SIDE_W : 0)
  );
}

/** Which sides of square `i` lie on the board's edge. */
export function boardEdges(n: number, i: number, cells = n * n): number {
  const r = Math.floor(i / n);
  const c = i % n;
  return (r === 0 ? SIDE_N : 0) | (c === n - 1 ? SIDE_E : 0) | (i + n >= cells ? SIDE_S : 0) | (c === 0 ? SIDE_W : 0);
}

export interface BoardJoins {
  /** Touching pairs: `a` is left of or above `b`. */
  pairs: { a: number; b: number; dir: "h" | "v" }[];
  /** Squares whose bottom-right corner four tiles meet at. */
  corners: number[];
}

/** The joins between touching tiles, leaving out the squares in `skip` (a tile being moved). */
export function boardJoins(board: readonly (string | null)[], n: number, skip: readonly number[] = []): BoardJoins {
  const on = (j: number) => j >= 0 && j < board.length && board[j] != null && !skip.includes(j);
  const pairs: BoardJoins["pairs"] = [];
  const corners: number[] = [];
  for (let i = 0; i < board.length; i++) {
    if (!on(i)) continue;
    const right = i % n < n - 1 && on(i + 1);
    const down = on(i + n);
    if (right) pairs.push({ a: i, b: i + 1, dir: "h" });
    if (down) pairs.push({ a: i, b: i + n, dir: "v" });
    if (right && down && on(i + n + 1)) corners.push(i);
  }
  return { pairs, corners };
}

/** The classic knob along an edge running 0..1, as (along, out) points of cubic curves. */
const KNOB: [number, number][][] = [
  [[0.41, 0], [0.42, 0.05], [0.395, 0.085]],
  [[0.34, 0.165], [0.42, 0.2], [0.5, 0.2]],
  [[0.58, 0.2], [0.66, 0.165], [0.605, 0.085]],
  [[0.58, 0.05], [0.59, 0], [0.63, 0]],
];

/**
 * The outline of a jigsaw piece of side `size`, drawn in a box with `margin` all round
 * (so knobs have room): an SVG path, closed. Knob depth is JIGSAW_DEPTH of the size.
 */
export function jigsawPath(size: number, edges: JigsawEdges, margin: number, reach: readonly [number, number, number, number] = [0, 0, 0, 0]): string {
  // A tile not yet measured has no size: an empty path, not NaNs.
  if (!(size > 0)) return "";
  const m = margin;
  // `reach` (T-0809): how far each side (top, right, bottom, left) moves out to meet a joined
  // neighbour. Knobs stay placed by the square itself, so two pieces' knob and socket line up.
  const [rn, re, rs, rw] = reach;
  const corners: [number, number][] = [[m - rw, m - rn], [m + size + re, m - rn], [m + size + re, m + size + rs], [m - rw, m + size + rs]];
  const starts: [number, number][] = [[m, m - rn], [m + size + re, m], [m + size, m + size + rs], [m - rw, m + size]];
  const r = (n: number) => Math.round(n * 100) / 100;
  let d = `M ${r(corners[0][0])} ${r(corners[0][1])}`;
  for (let e = 0; e < 4; e++) {
    const [x0, y0] = starts[e];
    const [x1, y1] = corners[(e + 1) % 4];
    const dir: [number, number][] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    const [ux, uy] = dir[e];
    // Outward normal: the edge direction turned left (the path runs clockwise on screen).
    const nx = uy;
    const ny = -ux;
    const sign = edges[e];
    const at = (t: number, h: number) => `${r(x0 + ux * t * size + nx * h * sign * size)} ${r(y0 + uy * t * size + ny * h * sign * size)}`;
    if (sign !== 0) {
      d += ` L ${at(0.37, 0)}`;
      for (const c of KNOB) d += ` C ${c.map(([t, h]) => at(t, h)).join(" ")}`;
    }
    d += ` L ${r(x1)} ${r(y1)}`;
  }
  return `${d} Z`;
}
