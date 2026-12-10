/**
 * Shared building blocks for the API contract (T-0498).
 *
 * The contract is the typed description of every player-facing route: what
 * it takes and what it returns. Phase 1 uses it in tests only (the routes
 * don't parse with it yet); in Phase 2 it moves to `packages/contract` and
 * becomes the app's typed client and the Hono server's input validation.
 *
 * Conventions
 * - `z.strictObject` where a stray field could leak something (answers,
 *   the graph, other players' data). Adding a field there means adding it
 *   here on purpose.
 * - `z.object` (extra keys allowed) where the shape is display data that
 *   grows often and leaks nothing.
 * - Error bodies are not standardised yet. The contract fixes the status
 *   codes; `ErrorBody` only says "JSON with an error string" where routes
 *   send one.
 */

import { z } from "zod";

/** Opaque item or link code: 8 chars of lowercase Crockford base32. */
export const Code = z.string().regex(/^[0-9abcdefghjkmnpqrstvwxyz]{8}$/);

/** Recipe code as the item API ships it: `r<position>:<item code>`. */
export const RecipeCode = z.string().regex(/^r\d+:[0-9abcdefghjkmnpqrstvwxyz]{8}$/);

/** YYYY-MM-DD. */
export const DayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const Tier = z.enum(["F", "N", "M", "C", "P", "S"]);
export const LinkType = z.enum(["f", "w", "n", "s", "e"]);
export const Confidence = z.enum(["established", "strong", "debated", "hypothesis"]);

export const ErrorBody = z.object({ error: z.string() });

/** One item as the puzzle and search surfaces show it. */
export const ItemCard = z.strictObject({
  code: Code,
  name: z.string().min(1),
  tier: Tier,
  kind: z.string().min(1),
  symbol: z.string().nullable(),
});

/** The edge taken to arrive at a path step; null for the first step. */
export const PathEdge = z
  .strictObject({ type: LinkType, direction: z.enum(["up", "down"]) })
  .nullable();

export const NonNegInt = z.number().int().nonnegative();
