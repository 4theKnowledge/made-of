/**
 * Combine looks (T-0797): how tiles are drawn in the game, picked per
 * device in the Look sheet. Cosmetic only: nothing here touches the
 * engine, scoring or what is dealt.
 *
 * Every look keeps the six tiers apart and the names readable: looks.test.ts
 * checks ink-on-fill contrast and that no two tier fills are close.
 */

export type LookTier = "F" | "N" | "M" | "C" | "P" | "S";
export const LOOK_TIERS: readonly LookTier[] = ["F", "N", "M", "C", "P", "S"];

export interface TileLook {
  id: LookId;
  name: string;
  /** One line for the picker. */
  tag: string;
  /** Tile fill per tier. */
  fill: Record<LookTier, string>;
  /** Border, shadow, name and pictogram ink. */
  ink: string;
  /** Border width, pt. */
  border: number;
  /** Corner radius, pt. */
  radius: number;
  /** Hard shadow offset, pt (0 for none). */
  shadow: number;
}

export const LOOK_IDS = ["classic", "bold", "soft", "retro"] as const;
export type LookId = (typeof LOOK_IDS)[number];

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
