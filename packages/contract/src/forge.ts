/**
 * Forge (T-0828): the signed-in player's best stars per level. Level ids
 * are the app's own (`packages/core/src/match/levels.ts`).
 */

import { z } from "zod";
import type { RouteMap } from "./route";

const LevelStars = z.strictObject({ level: z.string().min(1), stars: z.number().int().min(1).max(3) });

export const ForgeProgress = {
  response: z.strictObject({ levels: z.array(LevelStars) }),
};

export const ForgeWins = {
  body: z.strictObject({ wins: z.array(LevelStars).min(1).max(50) }),
  response: ForgeProgress.response,
};

export const forgeRoutes = {
  "GET /api/forge/progress": { auth: "user", ...ForgeProgress },
  "POST /api/forge/progress": {
    auth: "user",
    ...ForgeWins,
    notes: "Records wins; keeps the best stars per level. 400 on an unknown level or stars outside 1..3. Answers with the new bests.",
  },
} satisfies RouteMap;
