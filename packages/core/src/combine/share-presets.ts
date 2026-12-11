import type { ShareCard } from "./share-card";

/**
 * Sample Combine share cards for the share previews (T-0484): the web's
 * /admin/share and the app's admin Previews (T-0605). One per shape the
 * in-game Share button can produce. Add a preset whenever the card
 * gains a new shape.
 */

const BASE: ShareCard = {
  mode: "endless",
  day: "",
  themeName: "Everything",
  score: 0,
  made: 0,
  best: "",
  found: 0,
  longest: 0,
  shelf: 0,
  coreFound: 0,
  coreSize: 0,
  bonusFound: 0,
  bonusSize: 0,
  turns: 0,
  level: 0,
  missions: 0,
  outOfLives: false,
  bestSlug: "",
};

const card = (c: Partial<ShareCard>): ShareCard => ({ ...BASE, ...c });

export interface SharePreset {
  key: string;
  label: string;
  note: string;
  card: ShareCard;
}

export function sharePresets(today: string): SharePreset[] {
  return [
    {
      key: "endless-missions",
      label: "Endless · missions, out of lives",
      note: "What a finished endless run shares today: level, missions, best make tile.",
      card: card({
        score: 8420, made: 64, best: "Bread", bestSlug: "bread", found: 31, longest: 3, shelf: 4,
        level: 5, missions: 14, outOfLives: true,
      }),
    },
    {
      key: "endless-missions-early",
      label: "Endless · missions, early bank",
      note: "Short run, nothing shipped: best make falls back to the best thing made.",
      card: card({ score: 1260, made: 12, best: "Glass", bestSlug: "glass", found: 9, level: 1, missions: 2 }),
    },
    {
      key: "daily-done",
      label: "Daily · core list complete",
      note: "Leads with turns: squares for the core list, stars for the bonus row.",
      card: card({
        mode: "daily", day: today, themeName: "", score: 5120, made: 40, best: "Cake", found: 22,
        coreFound: 4, coreSize: 4, bonusFound: 2, bonusSize: 3, turns: 18,
      }),
    },
    {
      key: "daily-partial",
      label: "Daily · core list partial",
      note: "Ran out before finding the whole list.",
      card: card({
        mode: "daily", day: today, themeName: "", score: 2380, made: 25, found: 14,
        coreFound: 3, coreSize: 4, bonusSize: 3, turns: 40,
      }),
    },
    {
      key: "fast",
      label: "Fast",
      note: "Score only: no squares, no levels.",
      card: card({ mode: "fast", score: 3900, made: 38, best: "Steel", longest: 4 }),
    },
  ];
}
