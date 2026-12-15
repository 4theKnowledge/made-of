/**
 * Item, Explore, search, path and evidence contract. Hard rule: a response
 * holds at most one item's neighbourhood (plus, for Explore, its single
 * origin chain). `/api/items/:code/everything` is the only exception and is
 * paid only.
 */

import { z } from "zod";
import { Code, Confidence, LinkType, NonNegInt, PathEdge, RecipeCode, Tier } from "./common";
import type { RouteMap } from "./route";

const ApiEdge = z.strictObject({
  /** Opaque link code, for /api/links/:code/evidence. */
  code: Code,
  /** Opaque item code of the other end. */
  item: Code,
  type: LinkType,
  confidence: Confidence,
  recipe: RecipeCode.optional(),
});

export const ItemNeighbourhood = {
  response: z.strictObject({
    code: Code,
    slug: z.string().min(1),
    name: z.string().min(1),
    tier: Tier,
    recipes: z.array(
      z.strictObject({ code: RecipeCode, label: z.string().nullable(), position: NonNegInt }),
    ),
    up: z.array(ApiEdge),
    down: z.array(ApiEdge),
  }),
};

const ExploreItem = z.strictObject({
  slug: z.string().min(1),
  code: Code,
  name: z.string().min(1),
  tier: Tier,
  kind: z.string().min(1),
  /** The sub-kind's label, shown in place of the kind's (T-0802). */
  subkindLabel: z.string().nullable().optional(),
  symbol: z.string().nullable(),
  firstAppeared: z.string().nullable(),
  firstAppearedYa: z.number().nullable(),
  fact: z.string(),
});

const ExploreEdge = z.strictObject({
  type: LinkType,
  confidence: Confidence,
  recipeId: z.string().nullable(),
  linkCode: Code,
  hasEvidence: z.boolean(),
  item: ExploreItem,
});

export const ExploreViewContract = {
  response: z.strictObject({
    item: ExploreItem,
    recipes: z.array(
      z.strictObject({ id: z.string(), label: z.string().nullable(), position: NonNegInt }),
    ),
    up: z.array(ExploreEdge),
    down: z.array(ExploreEdge),
    /** One chain back to the big bang, not a tree. */
    originChain: z.array(ExploreItem),
    ancestorCount: NonNegInt,
    stepsFromBigBang: NonNegInt.nullable(),
    /** When the item first went live, ISO (T-0792); null for launch content. */
    addedAt: z.string().datetime({ offset: true }).nullable().optional(),
  }),
};

export const Search = {
  query: z.object({ q: z.string() }),
  response: z.strictObject({
    results: z
      .array(
        z.strictObject({
          code: Code,
          name: z.string(),
          slug: z.string(),
          tier: Tier,
          kind: z.string(),
          symbol: z.string().nullable(),
          /** Live within the last 7 days (T-0795, T-0796); omitted otherwise. */
          isNew: z.literal(true).optional(),
        }),
      )
      .max(10),
  }),
};

export const Path = {
  query: z.object({ from: Code, to: Code }),
  /** Codes only: one route, never the graph around it. */
  response: z.strictObject({
    length: NonNegInt,
    steps: z.array(z.strictObject({ item: Code, edge: PathEdge })),
  }),
};

export const Everything = {
  /** Paid only (402 otherwise). */
  response: z.strictObject({ items: z.array(Code) }),
};

export const LinkEvidence = {
  response: z.strictObject({
    evidence: z.array(
      z.strictObject({
        type: z.string(),
        stance: z.enum(["supports", "contradicts"]),
        summary: z.string(),
        sources: z.array(
          z.strictObject({
            id: z.string(),
            kind: z.enum([
              "paper",
              "book",
              "review",
              "news",
              "government",
              "university",
              "museum",
              "industry",
              "encyclopedia",
            ]),
            title: z.string(),
            authors: z.string().nullable(),
            year: z.number().int().nullable(),
            published: z.string().nullable(),
            url: z.string().nullable(),
          }),
        ),
      }),
    ),
  }),
};

/**
 * The Directory (`/directory`, and the app's Directory screen): every live,
 * non-canary item, A to Z by name. Names and tiles only, no links, so it
 * isn't the graph.
 */
export const ItemsDirectory = {
  response: z.strictObject({
    items: z.array(
      z.strictObject({
        code: Code,
        slug: z.string().min(1),
        name: z.string().min(1),
        tier: Tier,
        kind: z.string().min(1),
        symbol: z.string().nullable(),
        /** Live within the last 7 days (T-0795, T-0796); omitted otherwise. */
        isNew: z.literal(true).optional(),
      }),
    ),
  }),
};

export const itemRoutes = {
  "GET /api/items/[code]": {
    auth: "none",
    ...ItemNeighbourhood,
    limiter: "items",
    notes: "Includes canary links (bait); item pages filter them out.",
  },
  "GET /api/items/directory": {
    auth: "none",
    ...ItemsDirectory,
    limiter: "items",
    notes: "Live, non-canary items only; no links.",
  },
  "GET /api/items/[code]/everything": { auth: "paid", ...Everything, limiter: "everythingPerUser" },
  "GET /api/view/[code]": { auth: "none", ...ExploreViewContract, limiter: "items" },
  "GET /api/search": { auth: "none", ...Search, limiter: "search" },
  "GET /api/path": { auth: "none", ...Path, limiter: "pathAnonDaily" },
  "GET /api/links/[code]/evidence": { auth: "none", ...LinkEvidence, limiter: "evidence" },
} satisfies RouteMap;
