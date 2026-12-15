/**
 * The KB MCP's tools. Phase 1: reads and audits only (playbook 6.1, 6.2).
 * Each description's first line names its play class (playbook section 3).
 * Results are compact JSON with the target on the first line, and never
 * echo headers, cookies or keys.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ApiError, type AdminClient } from "./client";

const UUID = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "a uuid");

export const AUDITS = [
  "evidence",
  "confidence",
  "promotions",
  "reachability",
  "orphans",
  "duplicates",
  "pictograms",
  "canaries",
  "recipe-shape",
  "ids",
  "facts",
  "kinds",
] as const;

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

type Result = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

export function registerTools(server: McpServer, api: AdminClient): void {
  const header = `Target: ${api.target.name === "prod" ? "PRODUCTION" : "local"} (${api.target.origin})`;
  const ok = (data: unknown): Result => ({
    content: [{ type: "text", text: `${header}\n${typeof data === "string" ? data : JSON.stringify(data)}` }],
  });
  const run = async (fn: () => Promise<unknown>): Promise<Result> => {
    try {
      return ok(await fn());
    } catch (e) {
      const detail = e instanceof ApiError && e.body && typeof e.body === "object" ? `\n${JSON.stringify(e.body)}` : "";
      return { content: [{ type: "text", text: `${header}\nError: ${(e as Error).message}${detail}` }], isError: true };
    }
  };

  server.registerTool(
    "kb_item_search",
    {
      title: "Search items",
      description:
        "Read-only. Find knowledge-base items by name or slug, optionally by tier (F N M C P S), kind, sub-kind (none for items of the kind with no sub-kind yet), status (draft/review/live) or Combine theme. Returns id, slug, name, tier, kind, sub-kind, status, flags and recipe count, 50 a page by name; pass the returned cursor for the next page. With q, `proposed` also lists items open proposals in any batch would add (the duplicate check before kb_propose_item).",
      inputSchema: {
        q: z.string().max(100).optional().describe("Text in the name or slug"),
        tier: z.enum(["F", "N", "M", "C", "P", "S"]).optional(),
        kind: z.string().max(40).optional().describe("A kind code, see kb_kinds_list"),
        subkind: z.string().max(40).optional().describe("A sub-kind code, or none"),
        status: z.enum(["draft", "review", "live"]).optional(),
        theme: z.string().max(40).optional().describe("A Combine theme code, see kb_themes_list"),
        cursor: z.string().max(200).optional(),
        includeProposed: z.boolean().default(true).describe("Also list matching items open item.add proposals would add"),
      },
      annotations: READ,
    },
    ({ includeProposed, ...args }) =>
      run(() => api.request("GET", "/api/admin/kb/items", { query: { ...args, proposed: includeProposed && args.q ? "1" : undefined } })),
  );

  server.registerTool(
    "kb_items_lookup",
    {
      title: "Look up many items",
      description:
        "Read-only. Up to 100 items by slug or id in one call: each one's id, name and status, whether it is a member of `theme`, and the open proposal (batch) that would add it if it doesn't exist yet. Use it to check a batch's parts before filing.",
      inputSchema: {
        refs: z.array(z.string().min(1).max(120)).min(1).max(100).describe("Item slugs (hyphenated) or ids"),
        theme: z.string().max(40).optional().describe("A Combine theme code, e.g. everything"),
      },
      annotations: READ,
    },
    ({ refs, theme }) => run(() => api.request("GET", "/api/admin/kb/items/lookup", { query: { refs: refs.join(","), theme } })),
  );

  server.registerTool(
    "kb_item_get",
    {
      title: "Read one item",
      description:
        "Read-only. One item's neighbourhood: fields, Combine themes, each recipe with its named parts and how Combine sees it (playable, promote, endgame: over 7 parts, plays only while nothing uses the item), item-level links out, links in, and per link its confidence, canary flag and evidence count. Canary links are flagged isCanary: never cite one as fact.",
      inputSchema: { id: UUID.optional(), slug: z.string().max(200).optional() },
      annotations: READ,
    },
    ({ id, slug }) =>
      run(async () => {
        if (!id && !slug) throw new Error("give id or slug");
        return api.request("GET", "/api/admin/kb/item", { query: id ? { id } : { slug } });
      }),
  );

  server.registerTool(
    "kb_link_evidence_get",
    {
      title: "Read a link's evidence",
      description: "Read-only. One link (both ends, type, confidence, note, canary flag) and its evidence entries with their sources.",
      inputSchema: { linkId: UUID },
      annotations: READ,
    },
    ({ linkId }) => run(() => api.request("GET", `/api/admin/links/${linkId}/evidence`)),
  );

  server.registerTool(
    "kb_source_search",
    {
      title: "Search sources",
      description:
        "Read-only. Existing citation sources whose code, title, authors or url contains the text, with how many evidence entries cite each. Search before adding a source: never create a second code for the same work.",
      inputSchema: { q: z.string().max(200), limit: z.number().int().min(1).max(50).optional() },
      annotations: READ,
    },
    (args) => run(() => api.request("GET", "/api/admin/sources", { query: args })),
  );

  server.registerTool(
    "kb_kinds_list",
    {
      title: "List kinds",
      description:
        "Read-only. The vocabulary of what an item is: code, label, description, parent and whether it has a fallback pictogram. Kinds with no parent are the twelve top-level kinds an item's kind must be (chosen by the tests in content rules 2.2); a kind with a parent is a sub-kind of it, for kb_propose_item_subkind.",
      inputSchema: {},
      annotations: READ,
    },
    () =>
      run(async () => {
        const { kinds } = await api.request<{ kinds: Array<Record<string, unknown>> }>("GET", "/api/admin/kinds");
        return kinds.map(({ code, label, description, parent, pictogram }) => ({ code, label, description, parent: parent ?? null, hasPictogram: !!pictogram }));
      }),
  );

  server.registerTool(
    "kb_themes_list",
    {
      title: "List Combine themes",
      description: "Read-only. Combine themes: code, label, description, published flag and collection version.",
      inputSchema: {},
      annotations: READ,
    },
    () =>
      run(async () => {
        const { themes } = await api.request<{ themes: Array<Record<string, unknown>> }>("GET", "/api/admin/combine-themes");
        return themes.map(({ code, label, description, isPublished, collectionVersion, closureConfig }) => ({
          code,
          label,
          description,
          isPublished,
          collectionVersion,
          autoChain: closureConfig != null,
        }));
      }),
  );

  server.registerTool(
    "kb_theme_summary",
    {
      title: "Theme as Combine plays it",
      description:
        "Read-only. Per Combine theme (or the one given): members, playable recipes, promotes and their share, base ingredients, ages, the reachability validator's counts, and whether it is the active daily theme.",
      inputSchema: { theme: z.string().max(40).optional() },
      annotations: READ,
    },
    (args) => run(() => api.request("GET", "/api/admin/kb/theme-summary", { query: args })),
  );

  server.registerTool(
    "kb_pictogram_style",
    {
      title: "Pictogram style guide",
      description: "Read-only. The pictogram style guide (32×32 inner SVG, allowed elements, colour classes b l k w). Read before drawing.",
      inputSchema: {},
      annotations: READ,
    },
    () => run(() => api.text("/api/admin/bulk/pictogram-style")),
  );

  server.registerTool(
    "kb_audit",
    {
      title: "Audit the knowledge base",
      description: [
        "Read-only. Run one audit; findings come most severe first, items in published themes first, 50 a page (pass cursor for more). The summary carries counts per finding code.",
        "evidence: links with no evidence, one source only, evidence citing no source, cited sources with no url (canaries left out).",
        "confidence: debated/hypothesis links; established/strong links with contradicting evidence.",
        "promotions: one-ingredient recipes (promotes), items only made by promoting, promote chains, most-used promote partners. With theme, counts as that theme's bundle does.",
        "reachability: theme validator per published theme (or the one given): unbuildable members, members dealt raw because their over-7-part recipe is dropped (oversized_ingredient), dealt-but-unused orphans, members not live.",
        "orphans: items not reaching big bang, dead-end raws, live items in no theme.",
        "duplicates: near-duplicate names (case, punctuation, plurals) and items made by an identical recipe (info only: Combine lets the player pick which item a shared recipe makes).",
        "pictograms: missing pictograms, kind fallbacks, kinds without one, markup the sanitiser rejects. Elements with a symbol are left out: their tile shows the symbol.",
        "canaries: canary counts and any recipe-scoped, evidenced or inert canary. Never copy canary details into public text.",
        "recipe-shape: recipe sizes: over 7 parts plays only for an end product (endgame_recipe, info) and is dropped when another recipe uses the item (oversized_ingredient, error); over 36 never fits the board. Also empty recipes, collapsed self-references, recipe-scoped s links, item-level f/w/e links.",
        "ids: items whose id isn't the UUIDv5 of their slug.",
        "facts: facts against their recipes (T-0788): fact_missing, fact_unstamped (never written against its recipes) and fact_stale (the recipes changed since; rewrite it with kb_propose_item_text).",
        "kinds: kinds and sub-kinds (T-0802, content rules 2.2): kind_undescribed, kind_is_subkind and subkind_mismatch (errors), and no_subkind for live items of a kind that has sub-kinds; the summary counts items by sub-kind and those still without one.",
      ].join("\n"),
      inputSchema: {
        audit: z.enum(AUDITS),
        theme: z.string().max(40).optional().describe("Only findings about this theme's members"),
        code: z.string().max(60).optional().describe("Only findings with this code, e.g. no_evidence"),
        cursor: z.string().max(20).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: READ,
    },
    ({ audit, ...query }) => run(() => api.request("GET", `/api/admin/kb/audit/${audit}`, { query })),
  );
}
