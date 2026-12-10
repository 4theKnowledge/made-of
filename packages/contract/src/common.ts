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
 *
 * Ids: one scheme for the app (T-0578)
 * - An item is named by its opaque 8-char `code` wherever the contract
 *   names it outside a run: path params, query params, bodies and
 *   responses (Link, items, search, path, view, directory, account
 *   collections, home). `slug` may ride along only to build a public web
 *   URL (share links, "open on the web"); it's never sent back as an API
 *   id. (Feedback payloads are free text for admins and name items as the
 *   page shows them, slug included, on the web and in the app.)
 *   Links use the same 8-char codes; recipes `RecipeCode`.
 * - A Combine run is named by its UUID (`RunId`).
 * - Inside a run, items and recipes are named by the run's own handles
 *   (today the engine's UUIDs): board and tray slots, the `items` map,
 *   affordances, the item card and book, and reactions raised from a run's
 *   cards. The client treats them as opaque strings that only go back to
 *   that run's routes, and never navigates with them: an item page opens
 *   from the run's item card, whose `code` is set only once Explore can't
 *   spoil a discovery.
 * - Pictogram images are keyed by item name (`/api/pictograms/item/[name]`):
 *   a run's tiles carry a name but no code. Live items only.
 * - Other records (banners, feedback, changelog) keep their row UUIDs.
 * - Routes marked `client: "web"` (the web Combine's collection and theme
 *   completion) still ship raw item UUIDs for the web's local reducer. The
 *   app doesn't call them (its collection is `/api/account/collections`,
 *   by code); they change or retire with the web in Phase 7.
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
