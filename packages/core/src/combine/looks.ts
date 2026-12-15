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

export type LookPattern = "grid" | "dots" | "dither";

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
  /** A tier-coloured mark on the tile: a corner tab or a band across the top. */
  mark?: { shape: "tab" | "band"; color: Record<LookTier, string> };
  /** The pictogram's body fill ("#fff" in Classic); "none" draws outlines only. */
  paper?: string;
  /** A faint pattern over the fill, in `patternInk`. */
  pattern?: LookPattern;
  patternInk?: string;
  /** Names in mono capitals. */
  mono?: boolean;
  /** Border width, pt. */
  border: number;
  /** Dashed border. */
  dashed?: boolean;
  /** Corner radius, pt. */
  radius: number;
  /** Hard shadow offset, pt (0 for none). */
  shadow: number;
}

export const LOOK_IDS = ["classic", "neon", "blueprint", "newsprint", "pixel", "soft", "bold", "retro"] as const;
export type LookId = (typeof LOOK_IDS)[number];

const all = (c: string): Record<LookTier, string> => ({ F: c, N: c, M: c, C: c, P: c, S: c });

/** Today's tiles, exactly (constants/theme.ts TierFill and TileInk). */
const CLASSIC: TileLook = {
  id: "classic",
  name: "Classic",
  tag: "Pastel tiles, ink outlines",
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
    border: 1,
    dashed: true,
    radius: 2,
    shadow: 0,
  },
  {
    id: "newsprint",
    name: "Newsprint",
    tag: "Black ink, halftone, spot colour",
    fill: all("#F1EADB"),
    ink: "#1A1A1A",
    mark: { shape: "band", color: { F: "#7A4FC9", N: "#3D8A2E", M: "#D99A0B", C: "#1C8C95", P: "#C8442F", S: "#3C5FB0" } },
    paper: "#F1EADB",
    pattern: "dots",
    patternInk: "rgba(26,26,26,0.10)",
    mono: true,
    border: 1.5,
    radius: 0,
    shadow: 2,
  },
  {
    id: "pixel",
    name: "Pixel",
    tag: "8-bit brights, chunky and square",
    fill: { F: "#B68CFF", N: "#7FE36C", M: "#FFD33F", C: "#4FDCE3", P: "#FF8D6E", S: "#88A6FF" },
    ink: "#000000",
    pattern: "dither",
    patternInk: "rgba(0,0,0,0.10)",
    mono: true,
    border: 3,
    radius: 0,
    shadow: 4,
  },
  {
    id: "soft",
    name: "Soft",
    tag: "Light pastels, round corners",
    fill: { F: "#E6D2FA", N: "#D6EDCB", M: "#FBE3AE", C: "#CBECE8", P: "#FAD0C3", S: "#C9D9F7" },
    ink: "#2A2E35",
    border: 1,
    radius: 9,
    shadow: 0,
  },
  {
    id: "bold",
    name: "Bold",
    tag: "Bright fills, heavy outlines",
    fill: { F: "#B39BF7", N: "#8FD47A", M: "#FFC23D", C: "#5FD0C8", P: "#FF8A6B", S: "#8AA2F2" },
    ink: "#0B0D10",
    border: 2.5,
    radius: 2,
    shadow: 3,
  },
  {
    id: "retro",
    name: "Retro",
    tag: "Muted print colours, square",
    fill: { F: "#B9A7DA", N: "#A7C796", M: "#E6BE6E", C: "#8FC4BE", P: "#E09A86", S: "#9DAED8" },
    ink: "#2A2119",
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
  const shadow = look.glow ? `0 0 ${8 + lift * 2}px ${ink}` : s > 0 ? `${s}px ${s}px 0 ${look.ink}` : "none";
  return {
    fill: look.fill[tier],
    ink,
    edge: ink,
    paper: look.paper ?? "#fff",
    shadow,
    signature: look.mark?.color[tier] ?? look.accent?.[tier] ?? look.fill[tier],
  };
}
