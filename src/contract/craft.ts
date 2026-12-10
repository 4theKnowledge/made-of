/**
 * Craft ("From scratch") contract. Stateless: the client sends the codes it
 * holds and the server answers for that turn. A hint is one makeable item,
 * never the recipe tree; the state shows the target's own recipes only (one
 * level), plus what the player can make right now.
 */

import { z } from "zod";
import { Code, NonNegInt, Tier } from "./common";
import type { RouteMap } from "./route";

export const CraftDifficulty = z.enum(["easy", "medium", "hard", "extra"]);

/** An item as From Scratch shows it (with the fact for the pop-up). */
export const CraftItem = z.strictObject({
  slug: z.string().min(1),
  code: Code,
  name: z.string().min(1),
  tier: Tier,
  kind: z.string().min(1),
  symbol: z.string().nullable(),
  fact: z.string(),
  firstAppeared: z.string().nullable(),
});

/** What the player holds, as item codes. The big bang is always added. */
const Have = z.array(Code);

export const CraftPicker = {
  query: z.object({ difficulty: CraftDifficulty.optional(), q: z.string().optional() }),
  /** Names and codes of every pickable target; no edges. */
  response: z.strictObject({
    results: z.array(
      z.strictObject({
        code: Code,
        slug: z.string().min(1),
        name: z.string().min(1),
        tier: Tier.exclude(["F"]),
        kind: z.string().min(1),
        symbol: z.string().nullable(),
        difficulty: CraftDifficulty,
        par: z.number().int().positive(),
      }),
    ),
  }),
};

export const CraftState = {
  body: z.strictObject({ haveCodes: Have, targetCode: Code }),
  response: z.strictObject({
    target: CraftItem,
    /** The target's own recipes, one level deep. */
    targetRecipes: z.array(
      z.strictObject({
        id: z.guid(),
        label: z.string().nullable(),
        position: NonNegInt,
        requires: z.array(
          z.strictObject({
            slug: z.string().min(1),
            code: Code,
            name: z.string().min(1),
            tier: Tier,
            kind: z.string().min(1),
            symbol: z.string().nullable(),
            have: z.boolean(),
          }),
        ),
      }),
    ),
    bestRecipeIndex: NonNegInt,
    par: NonNegInt,
    /** Items makeable from what the player holds. */
    ready: z.array(CraftItem),
    /** How many items are still missing (a count, not the list). */
    missing: NonNegInt,
    won: z.boolean(),
  }),
};

export const CraftHint = {
  body: z.strictObject({ haveCodes: Have, targetCode: Code }),
  /** One item makeable now, never more. Null once nothing is missing. */
  response: z.strictObject({
    hint: z.strictObject({ code: Code, slug: z.string().min(1), name: z.string().min(1) }).nullable(),
  }),
};

export const CraftMake = {
  body: z.strictObject({
    haveCodes: Have,
    makeCode: Code,
    targetCode: Code.optional(),
    /** Stats for a signed-in win; clamped server-side. */
    moves: z.number().optional(),
    hints: z.number().optional(),
    timeMs: z.number().optional(),
    stars: z.number().optional(),
    points: z.number().optional(),
    badHides: z.number().optional(),
  }),
  response: z.union([
    z.strictObject({ ok: z.literal(true), item: CraftItem, won: z.boolean() }),
    z.strictObject({ ok: z.literal(false), reason: z.literal("not_craftable") }),
  ]),
};

export const craftRoutes = {
  "GET /api/craft/picker": {
    auth: "none",
    ...CraftPicker,
    limiter: "scratch",
    notes: "An unknown difficulty filters to nothing (200, empty), not 400.",
  },
  "POST /api/craft/state": { auth: "none", ...CraftState, limiter: "scratch" },
  "POST /api/craft/hint": { auth: "none", ...CraftHint, limiter: "scratch" },
  "POST /api/craft/make": {
    auth: "optional",
    ...CraftMake,
    limiter: "scratch",
    notes: "Signed in, a win (makeCode = targetCode) records a `progress` row of kind `craft`.",
  },
} satisfies RouteMap;
