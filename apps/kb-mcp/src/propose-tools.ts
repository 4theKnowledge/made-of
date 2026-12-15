/**
 * Proposal tools (Phases 3 and 4, playbook 6.3 to 6.5). Agents never write to the
 * knowledge base: every change is filed as a proposal in a batch, and an
 * admin approves or rejects it at /admin/kb. Filing writes nothing; the
 * server checks the proposal (target exists, sources exist, the pictogram
 * sanitises, it changes something) and records the values it replaces.
 *
 * Each propose tool takes the batch, the change and a rationale. Revise and
 * withdraw act only on proposals this client filed. Class L and C tools
 * (T-0695) change play: the reviewer approves them against the batch's
 * impact report, which kb_batch_impact shows the agent too.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sanitisePictogram } from "../../../packages/core/src/pictograms/sanitise";
import { ApiError, type AdminClient } from "./client";

const UUID = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "a uuid");
const CODE = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "a code");
const SOURCE_CODE = z.string().regex(/^src:[a-z0-9][a-z0-9.-]{0,78}$/, "src:<surname>-<year>");
const SOURCE_KIND = z.enum(["paper", "book", "review", "news", "government", "university", "museum", "industry", "encyclopedia"]);
const EVIDENCE_TYPE = z.string().regex(/^[a-z][a-z-]{1,30}$/).describe("A lowercase category such as process, historical, chemistry, biological, geological");
const STATUS = z.enum(["open", "withdrawn", "rejected", "applied", "stale", "failed"]);
/** MAX_OPEN_PER_BATCH in src/lib/kb-proposals/engine.ts. */
const MAX_OPEN = 200;

const BATCH = UUID.describe("The batch from kb_batch_new");
const RATIONALE = z.string().min(10).max(2000).describe("Why, in plain words: what you read and why this is better");
const READ = z.array(SOURCE_CODE).max(20).optional().describe("Source codes you read for this (optional)");
const CITED = z.array(SOURCE_CODE).min(1).max(20).describe("Source codes behind this change (required): existing, or proposed earlier in the batch");
const ITEM = z.string().min(1).max(120).describe("Item uuid, or slug (a slug can name an item kb_propose_item adds earlier in the batch)");
const CONFIDENCE = z.enum(["established", "strong", "debated", "hypothesis"]);
const PART = z.object({
  type: z.enum(["f", "w", "n", "e"]).describe("f made from, w made with (a tool), n depends on, e evolved from"),
  item: ITEM,
  confidence: CONFIDENCE.optional(),
  note: z.string().max(500).nullable().optional(),
});

/** The slug the server derives from a name (src/data/load.ts). */
const slugOf = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** An impact answer with only the outcomes that wouldn't apply (U10). */
export function compactImpact(data: { outcomes: Array<{ status: string }> } & Record<string, unknown>) {
  const counts: Record<string, number> = {};
  for (const o of data.outcomes) counts[o.status] = (counts[o.status] ?? 0) + 1;
  const { outcomes, ...rest } = data;
  return { counts, notApplied: outcomes.filter((o) => o.status !== "applied"), ...rest };
}

/** Filing a proposal changes nothing in the knowledge base. */
const PROPOSE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

type Result = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

export function registerProposeTools(server: McpServer, api: AdminClient): void {
  const header = `Target: ${api.target.name === "prod" ? "PRODUCTION" : "local"} (${api.target.origin})`;
  const out = (text: string, isError = false): Result => ({ content: [{ type: "text", text: `${header}\n${text}` }], ...(isError ? { isError } : {}) });
  const run = async (fn: () => Promise<unknown>, note?: string): Promise<Result> => {
    try {
      const data = await fn();
      return out(`${typeof data === "string" ? data : JSON.stringify(data)}${note ? `\n${note}` : ""}`);
    } catch (e) {
      const detail = e instanceof ApiError && e.body && typeof e.body === "object" ? `\n${JSON.stringify(e.body)}` : "";
      return out(`Error: ${(e as Error).message}${detail}`, true);
    }
  };
  const defined = <T extends Record<string, unknown>>(o: T) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
  const file = (batchId: string, op: string, target: string, payload: Record<string, unknown>, rationale: string, sources?: string[]) =>
    run(
      () =>
        api.request("POST", `/api/admin/kb/batches/${batchId}/proposals`, {
          body: defined({ op, target, payload, rationale, sources }),
        }),
      "Filed: nothing changes until an admin approves it at /admin/kb.",
    );

  /* ------------------------------------------------------ batches and proposals */

  server.registerTool(
    "kb_batch_new",
    {
      title: "Start a batch of proposals",
      description: [
        "Start a batch for one piece of work, tied to its pm task. Keep a batch to one kind of change (say, evidence for twenty links) so it can be reviewed in one sitting. Every proposal tool files into a batch.",
        `A batch holds at most ${MAX_OPEN} open proposals (a new item costs about 4: source, item, recipe, publish); give plannedProposals and the batch is refused when it won't fit. Every filing answers with the room left.`,
        "dependsOn: batches whose new items and sources this one may name before they are approved (slug refs and source codes resolve across them). The reviewer must decide those batches first; kb_batch_impact applies them first.",
        "You can fix the title, summary and dependsOn later with kb_batch_edit, and close a batch you abandon with kb_batch_close.",
      ].join("\n"),
      inputSchema: {
        title: z.string().min(3).max(200),
        taskId: z.string().regex(/^T-\d{4,}$/).optional().describe("The pm task, e.g. T-0700"),
        summary: z.string().max(2000).optional().describe("What the batch is for, for the reviewer"),
        dependsOn: z.array(UUID).max(10).optional().describe("Batches whose new items or sources this one uses"),
        plannedProposals: z.number().int().min(1).optional().describe("How many proposals you plan to file"),
      },
      annotations: PROPOSE,
    },
    ({ plannedProposals, ...body }) => {
      if (plannedProposals && plannedProposals > MAX_OPEN) {
        return out(`Error: ${plannedProposals} proposals won't fit; a batch holds at most ${MAX_OPEN} open. Split the work into ${Math.ceil(plannedProposals / MAX_OPEN)} or more batches (about 40 new items each).`, true);
      }
      return run(() => api.request("POST", "/api/admin/kb/batches", { body: defined(body) }));
    },
  );

  server.registerTool(
    "kb_batch_edit",
    {
      title: "Edit a batch",
      description: "Change a batch you started: its title, its summary (keep it true to what the batch now holds), or the batches it depends on. Not once it is closed.",
      inputSchema: {
        batchId: BATCH,
        title: z.string().min(3).max(200).optional(),
        summary: z.string().max(2000).nullable().optional(),
        dependsOn: z.array(UUID).max(10).optional().describe("Replaces the list"),
      },
      annotations: PROPOSE,
    },
    ({ batchId, ...fields }) => {
      const body = defined(fields);
      if (!Object.keys(body).length) return out("Error: nothing to change", true);
      return run(() => api.request("PATCH", `/api/admin/kb/batches/${batchId}`, { body }));
    },
  );

  server.registerTool(
    "kb_batch_close",
    {
      title: "Close a batch",
      description:
        "Close a batch you started and won't finish (an empty placeholder, or work moved elsewhere): its proposals still to decide are withdrawn, and it takes no more. Applied and rejected proposals stay as they are.",
      inputSchema: { batchId: BATCH },
      annotations: PROPOSE,
    },
    ({ batchId }) => run(() => api.request("POST", `/api/admin/kb/batches/${batchId}/close`)),
  );

  server.registerTool(
    "kb_batches_list",
    {
      title: "List batches",
      description: "Batches with a proposal still to decide (default), or all batches newest first, with counts by status.",
      inputSchema: { all: z.boolean().default(false) },
      annotations: READ_ONLY,
    },
    ({ all }) => run(() => api.request("GET", "/api/admin/kb/batches", { query: { status: all ? "all" : "open" } })),
  );

  server.registerTool(
    "kb_batch_get",
    {
      title: "Read a batch",
      description: "A batch's proposals in apply order, each with its status, what it replaces, the reviewer's note, and its target in words.",
      inputSchema: { batchId: UUID },
      annotations: READ_ONLY,
    },
    ({ batchId }) => run(() => api.request("GET", `/api/admin/kb/batches/${batchId}`)),
  );

  server.registerTool(
    "kb_proposals_list",
    {
      title: "List proposals",
      description:
        "Proposals newest first, by status, batch, op or target. Check rejected ones for the reviewer's note before filing similar work, and stale or failed ones to revise.",
      inputSchema: {
        status: z.array(STATUS).optional(),
        batchId: UUID.optional(),
        op: z.string().max(40).optional(),
        target: z.string().max(120).optional(),
        cursor: z.string().optional(),
      },
      annotations: READ_ONLY,
    },
    ({ status, batchId, op, target, cursor }) =>
      run(() =>
        api.request("GET", "/api/admin/kb/proposals", {
          query: { status: status?.join(","), batch: batchId, op, target, cursor },
        }),
      ),
  );

  server.registerTool(
    "kb_proposal_revise",
    {
      title: "Revise a proposal",
      description:
        "Change an open, stale or failed proposal you filed: its payload (same shape the propose tool sent, as an object), target, rationale or sources. It is re-checked, what it replaces is captured again, and it goes back to open. With no fields it only refreshes: use that on a stale proposal whose payload is still right (the stale reason says what changed).",
      inputSchema: {
        proposalId: UUID,
        payload: z.record(z.string(), z.unknown()).optional(),
        target: z.string().max(120).optional(),
        rationale: RATIONALE.optional(),
        sources: z.array(SOURCE_CODE).max(20).optional(),
      },
      annotations: PROPOSE,
    },
    ({ proposalId, ...fields }) =>
      run(() => api.request("PATCH", `/api/admin/kb/proposals/${proposalId}`, { body: defined(fields) })),
  );

  server.registerTool(
    "kb_proposal_withdraw",
    {
      title: "Withdraw a proposal",
      description: "Withdraw an open, stale or failed proposal you filed.",
      inputSchema: { proposalId: UUID },
      annotations: PROPOSE,
    },
    ({ proposalId }) => run(() => api.request("POST", `/api/admin/kb/proposals/${proposalId}/withdraw`)),
  );

  /* ------------------------------------------------------------ propose (class N) */

  server.registerTool(
    "kb_propose_item_text",
    {
      title: "Propose an item's text",
      description:
        "Class N (neutral). Propose an item's fact (one or two plain sentences), firstAppeared (e.g. 4.4bya, 1850), symbol or tags. Never touches tier, kind, status or slug.",
      inputSchema: {
        batchId: BATCH,
        itemId: UUID,
        fact: z.string().min(10).max(600).optional(),
        firstAppeared: z.string().max(40).nullable().optional(),
        symbol: z.string().max(8).nullable().optional(),
        tags: z.array(z.string().max(40)).max(20).optional(),
        rationale: RATIONALE,
        read: READ,
      },
      annotations: PROPOSE,
    },
    ({ batchId, itemId, rationale, read, ...fields }) => {
      const payload = defined(fields);
      if (!Object.keys(payload).length) return out("Error: nothing to change", true);
      return file(batchId, "item.text", itemId, payload, rationale, read);
    },
  );

  server.registerTool(
    "kb_propose_fact_confirm",
    {
      title: "Confirm an item's fact as it stands",
      description:
        "Class N (neutral). Confirm that an item's current fact still reads true against its current recipes, without changing it; approval stamps it (the facts audit stops listing it as fact_unstamped or fact_stale). Give the fact exactly as it is now. To change the text use kb_propose_item_text instead.",
      inputSchema: { batchId: BATCH, itemId: UUID, fact: z.string().min(1).max(2000), rationale: RATIONALE, read: READ },
      annotations: PROPOSE,
    },
    ({ batchId, itemId, fact, rationale, read }) => file(batchId, "item.fact_confirm", itemId, { fact }, rationale, read),
  );

  server.registerTool(
    "kb_propose_item_subkind",
    {
      title: "Set an item's sub-kind",
      description:
        "Class N (neutral: the Combine engine reads an item's kind, not its sub-kind). Set an item's sub-kind to a sub-kind of its kind (kb_kinds_list: a kind whose parent is the item's kind), or null to clear it. A sub-kind added earlier in the batch with kb_propose_subkind counts. To change the kind itself use kb_propose_item_structure; that clears a sub-kind that no longer fits.",
      inputSchema: { batchId: BATCH, itemId: UUID, subkind: z.string().min(1).max(40).nullable(), rationale: RATIONALE, read: READ },
      annotations: PROPOSE,
    },
    ({ batchId, itemId, subkind, rationale, read }) => file(batchId, "item.subkind", itemId, { subkind }, rationale, read),
  );

  server.registerTool(
    "kb_propose_subkind",
    {
      title: "Add a sub-kind",
      description:
        "Class N. A new sub-kind under one of the twelve top-level kinds, one level deep (content rules 2.2). The description says what is in it and what is not. New top-level kinds are a game decision and are never proposed.",
      inputSchema: {
        batchId: BATCH,
        code: z.string().min(1).max(40).describe("Lowercase a-z, 0-9 and -, e.g. drink"),
        parent: z.string().min(1).max(40).describe("The top-level kind, e.g. food"),
        label: z.string().min(1).max(40),
        description: z.string().min(1).max(500),
        rationale: RATIONALE,
        read: READ,
      },
      annotations: PROPOSE,
    },
    ({ batchId, code, parent, label, description, rationale, read }) => file(batchId, "kind.add", code, { parent, label, description }, rationale, read),
  );

  server.registerTool(
    "kb_propose_kind_text",
    {
      title: "Edit a kind's label or description",
      description: "Class N. A kind's or sub-kind's label or description (null clears the description). The description says what is in the kind and what is not, after the tests in content rules 2.2.",
      inputSchema: {
        batchId: BATCH,
        code: z.string().min(1).max(40),
        label: z.string().min(1).max(40).optional(),
        description: z.string().max(500).nullable().optional(),
        rationale: RATIONALE,
        read: READ,
      },
      annotations: PROPOSE,
    },
    ({ batchId, code, rationale, read, ...fields }) => {
      const payload = defined(fields);
      if (!Object.keys(payload).length) return out("Error: nothing to change", true);
      return file(batchId, "kind.text", code, payload, rationale, read);
    },
  );

  server.registerTool(
    "kb_propose_item_rename",
    {
      title: "Propose renaming an item",
      description:
        "Class N (neutral), but players see names in share text and link previews: say so in the rationale so the reviewer checks /admin/share. Display name only; the slug never changes. Lowercase, as the KB stores names.",
      inputSchema: { batchId: BATCH, itemId: UUID, name: z.string().min(1).max(80), rationale: RATIONALE, read: READ },
      annotations: PROPOSE,
    },
    ({ batchId, itemId, name, rationale, read }) => file(batchId, "item.rename", itemId, { name }, rationale, read),
  );

  server.registerTool(
    "kb_propose_link_note",
    {
      title: "Propose a link's note",
      description: "Class N (neutral). Set or clear the admin note on a link.",
      inputSchema: { batchId: BATCH, linkId: UUID, note: z.string().max(500).nullable(), rationale: RATIONALE, read: READ },
      annotations: PROPOSE,
    },
    ({ batchId, linkId, note, rationale, read }) => file(batchId, "link.note", linkId, { note }, rationale, read),
  );

  server.registerTool(
    "kb_propose_recipe_label",
    {
      title: "Propose a recipe's label",
      description: "Class N (neutral). Set or clear a recipe's label. Never its parts or position.",
      inputSchema: { batchId: BATCH, recipeId: UUID, label: z.string().max(80).nullable(), rationale: RATIONALE, read: READ },
      annotations: PROPOSE,
    },
    ({ batchId, recipeId, label, rationale, read }) => file(batchId, "recipe.label", recipeId, { label }, rationale, read),
  );

  server.registerTool(
    "kb_propose_evidence",
    {
      title: "Propose evidence for a link",
      description: [
        "Class N (neutral). With linkId: a new evidence entry on that link. With part: a new entry on a link named by its ends, which may be added earlier in this batch (or a batch it depends on) by kb_propose_recipe or kb_propose_link, so a new item gets its evidence in the same batch. With evidenceId: correct that entry (only the fields you give; sources replaces the list).",
        "Cite sources by code: existing ones (kb_source_search) or ones proposed earlier in the same batch (kb_propose_source). The reviewer approves them together.",
        "Only cite what you have read: you must have fetched the page or found the book, and the summary must say in plain words what that source says about this link. Record disagreement with stance contradicts. Canary links refuse evidence.",
      ].join("\n"),
      inputSchema: {
        batchId: BATCH,
        linkId: UUID.optional(),
        part: z
          .object({
            item: ITEM.describe("The item the link belongs to: the recipe's output, or an item-level link's from"),
            linkType: z.enum(["f", "w", "n", "e", "s"]),
            part: ITEM.describe("The part (or the item-level link's to)"),
            recipe: z.string().max(80).nullable().optional().describe("The recipe's label, when the item has the part in several recipes (\"\" for an unlabelled one)"),
          })
          .optional(),
        evidenceId: UUID.optional(),
        type: EVIDENCE_TYPE.optional(),
        stance: z.enum(["supports", "contradicts"]).optional(),
        summary: z.string().min(10).max(2000).optional(),
        sources: z.array(SOURCE_CODE).min(1).max(10).optional(),
        rationale: RATIONALE,
      },
      annotations: PROPOSE,
    },
    async ({ batchId, linkId, part, evidenceId, rationale, ...fields }) => {
      if ([linkId, part, evidenceId].filter(Boolean).length !== 1) {
        return out("Error: give one of linkId or part (new entry) or evidenceId (correction)", true);
      }
      if (linkId || part) {
        const missing = (["type", "stance", "summary", "sources"] as const).filter((k) => fields[k] === undefined);
        if (missing.length) return out(`Error: a new entry needs ${missing.join(", ")}`, true);
        if (part) {
          const { item, ...ends } = part;
          return file(batchId, "evidence.part", item, defined({ ...fields, ...ends }), rationale, fields.sources);
        }
        return file(batchId, "evidence.add", linkId!, fields, rationale, fields.sources);
      }
      const patch = defined(fields);
      if (!Object.keys(patch).length) return out("Error: nothing to change", true);
      return file(batchId, "evidence.edit", evidenceId!, patch, rationale, fields.sources);
    },
  );

  server.registerTool(
    "kb_propose_source",
    {
      title: "Propose a source",
      description: [
        "Class N (neutral). add: a new citation source (search first with kb_source_search: never a second code for the same work). edit: fix an existing source's details, such as a broken url; its code never changes.",
        "Code: src:<first-author-surname>-<year>. A new source needs a url, or authors and a year for a book or paper. Prefer stable references (DOI, publisher, museum or government page, encyclopedia entry); record kind honestly.",
      ].join("\n"),
      inputSchema: {
        batchId: BATCH,
        action: z.enum(["add", "edit"]),
        code: SOURCE_CODE,
        kind: SOURCE_KIND.optional(),
        title: z.string().min(2).max(500).optional(),
        authors: z.string().max(500).nullable().optional(),
        year: z.number().int().min(-3000).max(2100).nullable().optional(),
        published: z.string().max(200).nullable().optional().describe("Publisher or journal"),
        url: z.string().url().nullable().optional(),
        rationale: RATIONALE,
      },
      annotations: PROPOSE,
    },
    async ({ batchId, action, code, rationale, ...fields }) => {
      const body = defined(fields);
      if (action === "add") return file(batchId, "source.add", code, { code, ...body }, rationale);
      if (!Object.keys(body).length) return out("Error: nothing to change", true);
      return file(batchId, "source.edit", code, body, rationale);
    },
  );

  server.registerTool(
    "kb_propose_pictogram",
    {
      title: "Propose a pictogram",
      description: [
        "Class N (neutral). Propose a pictogram for an item, a kind (the fallback for its items) or a Combine theme, or null to clear it.",
        "32×32 inner SVG on one line, colour only through classes b, l, k, w: read kb_pictogram_style and two or three existing pictograms of the same kind first, and match their weight.",
        "dryRun (default true) only runs the sanitiser and returns the cleaned markup; call again with dryRun false to file it. The reviewer sees it drawn in light and dark beside the current one.",
      ].join("\n"),
      inputSchema: {
        batchId: BATCH,
        target: z.enum(["item", "kind", "theme"]),
        id: z.string().max(60).describe("Item uuid, kind code or theme code"),
        svg: z.string().max(8000).nullable().describe("Inner SVG markup, or null to clear"),
        dryRun: z.boolean().default(true),
        rationale: RATIONALE,
      },
      annotations: PROPOSE,
    },
    async ({ batchId, target, id, svg, dryRun, rationale }) => {
      const idOk = target === "item" ? UUID.safeParse(id).success : CODE.safeParse(id).success;
      if (!idOk) return out(`Error: id is not a valid ${target === "item" ? "item uuid" : `${target} code`}`, true);
      let markup: string | null = null;
      if (svg !== null && svg.trim() !== "") {
        const s = sanitisePictogram(svg);
        if (!s.ok) return out(`Error: the sanitiser rejects it: ${s.errors.join("; ")}`, true);
        markup = s.value;
      }
      if (dryRun) return out(JSON.stringify({ dryRun: true, target, id, sanitised: markup }));
      return file(batchId, `${target}.pictogram`, id, { pictogram: markup }, rationale);
    },
  );

  /* ---------------------------------------------- impact and play-affecting (Phase 4) */

  server.registerTool(
    "kb_batch_impact",
    {
      title: "Impact of batches on play",
      description: [
        "The play-impact report for a batch's open proposals (or the ones named), or for several batches approved together in the order given (batchIds): the server applies them in a transaction, measures, and rolls back, so nothing changes. Batches they depend on that are still open are applied first.",
        "Says which would apply, go stale or fail, and per theme the recipes and promotes added or removed, base ingredients, ages (and the items whose age moved most), members made unbuildable, runs that would end, completion drops, the Combine daily and Daily link days touched, items becoming universal keys (partners), and recipes that share their ingredients with another item, live or in another open batch (shared).",
        "Blocking results stop the reviewer from approving: fix them (revise or withdraw) before asking for review. Warnings the reviewer must accept; say in the batch summary why they are worth it.",
        "By default only proposals that wouldn't apply are listed, with counts for the rest; full lists every outcome. Limited to 6 calls a minute: run it once per batch, not in a loop.",
      ].join("\n"),
      inputSchema: {
        batchId: UUID.optional(),
        batchIds: z.array(UUID).min(1).max(20).optional().describe("Several batches, measured together in this order"),
        proposalIds: z.array(UUID).max(200).optional().describe("With batchId only: just these proposals"),
        full: z.boolean().default(false),
      },
      annotations: READ_ONLY,
    },
    async ({ batchId, batchIds, proposalIds, full }) => {
      if (!!batchId === !!batchIds) return out("Error: give batchId or batchIds", true);
      return run(async () => {
        const data = (await (batchId
          ? api.request("GET", `/api/admin/kb/batches/${batchId}/impact`, { query: { ids: proposalIds?.join(",") } })
          : api.request("GET", "/api/admin/kb/impact", { query: { batches: batchIds!.join(",") } }))) as {
          outcomes: Array<{ status: string }>;
        } & Record<string, unknown>;
        return full ? data : compactImpact(data);
      });
    },
  );

  server.registerTool(
    "kb_propose_link",
    {
      title: "Propose an item-level link",
      description: [
        "Class L (can change the Daily link; ends no Combine run). add: an item-level link from one item to another: n (depends on) or s (comes from). remove: an item-level link by id; its evidence goes with it.",
        "Recipe parts (f, w, e, and n inside a recipe) change through kb_propose_recipe. Canary links and items stay with the owner.",
      ].join("\n"),
      inputSchema: {
        batchId: BATCH,
        action: z.enum(["add", "remove"]),
        from: ITEM.optional(),
        type: z.enum(["n", "s"]).optional(),
        to: ITEM.optional(),
        confidence: CONFIDENCE.optional(),
        note: z.string().max(500).nullable().optional(),
        linkId: UUID.optional().describe("For remove"),
        rationale: RATIONALE,
        sources: CITED.optional().describe("Required for add"),
      },
      annotations: PROPOSE,
    },
    ({ batchId, action, from, type, to, confidence, note, linkId, rationale, sources }) => {
      if (action === "remove") {
        if (!linkId) return out("Error: remove needs linkId", true);
        return file(batchId, "link.remove", linkId, {}, rationale, sources);
      }
      if (!from || !type || !to) return out("Error: add needs from, type and to", true);
      if (!sources?.length) return out("Error: add needs the sources behind the link", true);
      return file(batchId, "link.add", from, defined({ type, to, confidence, note }), rationale, sources);
    },
  );

  server.registerTool(
    "kb_propose_confidence",
    {
      title: "Propose a link's confidence",
      description:
        "Class L. Change a link's confidence, citing the sources that justify it (add the evidence with kb_propose_evidence in the same batch). The Daily link walks only established and strong links, so lowering one can lengthen or break a day: check kb_batch_impact.",
      inputSchema: { batchId: BATCH, linkId: UUID, confidence: CONFIDENCE, rationale: RATIONALE, sources: CITED },
      annotations: PROPOSE,
    },
    ({ batchId, linkId, confidence, rationale, sources }) => file(batchId, "link.confidence", linkId, { confidence }, rationale, sources),
  );

  server.registerTool(
    "kb_propose_item",
    {
      title: "Propose a new item",
      description: [
        "Class C. A new item, created as a draft (never live): it reaches no player until kb_propose_publish, in the same batch or a later one.",
        "Its slug comes from the name and is its address for later proposals in the batch (recipes, links, members, publishing). Search first (kb_items_search): never a second item for the same thing. Names are lowercase.",
      ].join("\n"),
      inputSchema: {
        batchId: BATCH,
        name: z.string().min(1).max(80),
        tier: z.enum(["F", "N", "M", "C", "P", "S"]),
        kind: CODE.describe("A kind code from kb_kinds"),
        fact: z.string().min(10).max(600),
        firstAppeared: z.string().max(40).nullable().optional(),
        symbol: z.string().max(8).nullable().optional(),
        tags: z.array(z.string().max(40)).max(20).optional(),
        rationale: RATIONALE,
        read: READ,
      },
      annotations: PROPOSE,
    },
    ({ batchId, rationale, read, ...fields }) => {
      const slug = slugOf(fields.name);
      if (!slug) return out("Error: the name makes no slug", true);
      return file(batchId, "item.add", slug, defined(fields), rationale, read);
    },
  );

  for (const [tool, op, title, what] of [
    ["kb_propose_publish", "item.publish", "Propose publishing an item", "Publish a draft (status live): it enters item pages, Combine bundles and the Daily link. Usually the last proposal of a batch that adds the item, its recipe and its theme membership."],
    ["kb_propose_archive", "item.archive", "Propose archiving an item", "Archive a live item (status draft): it leaves the graph; its rows stay. If players have found it, the impact report warns and the admin confirms: it stays in their collection as historic. To keep it out of Combine but on item pages, propose isCombineExcluded with kb_propose_item_structure instead."],
  ] as const) {
    server.registerTool(
      tool,
      {
        title,
        description: `Class C. ${what}`,
        inputSchema: { batchId: BATCH, item: ITEM, rationale: RATIONALE, read: READ },
        annotations: PROPOSE,
      },
      ({ batchId, item, rationale, read }) => file(batchId, op, item, {}, rationale, read),
    );
  }

  server.registerTool(
    "kb_propose_item_structure",
    {
      title: "Propose an item's tier, kind or Combine exclusion",
      description:
        "Class C. An item's tier, kind or isCombineExcluded (true keeps it out of Combine bundles but on item pages and in the Daily link). Ends runs only in themes whose bundle actually changes.",
      inputSchema: {
        batchId: BATCH,
        item: ITEM,
        tier: z.enum(["F", "N", "M", "C", "P", "S"]).optional(),
        kind: CODE.optional(),
        isCombineExcluded: z.boolean().optional(),
        rationale: RATIONALE,
        read: READ,
      },
      annotations: PROPOSE,
    },
    ({ batchId, item, rationale, read, ...fields }) => {
      const payload = defined(fields);
      if (!Object.keys(payload).length) return out("Error: nothing to change", true);
      return file(batchId, "item.structure", item, payload, rationale, read);
    },
  );

  server.registerTool(
    "kb_propose_recipe",
    {
      title: "Propose a recipe change",
      description: [
        "Class C (Combine plays recipes). add: a new recipe for item, with its parts. parts: add or remove parts of recipeId in place (remove names part items; a recipe keeps at least one part). reorder: item's recipes in a new order (order lists every recipe id).",
        "Turning a promote (one-part recipe) into a real recipe is the main job (docs/runbooks/14_12_2026-KB-CONTENT-RULES.md section 3.3): add the missing ingredients from the sources. Cite the sources behind every add and parts change.",
        "Check kb_batch_impact before asking for review: a part made from the recipe's own output closes a cycle and the report blocks it.",
      ].join("\n"),
      inputSchema: {
        batchId: BATCH,
        action: z.enum(["add", "parts", "reorder"]),
        item: ITEM.optional().describe("For add and reorder"),
        recipeId: UUID.optional().describe("For parts"),
        parts: z.array(PART).max(12).optional().describe("add: the recipe's parts; parts: parts to add"),
        remove: z.array(ITEM).max(12).optional().describe("parts: part items to remove"),
        order: z.array(UUID).max(50).optional().describe("reorder: every recipe id of the item"),
        label: z.string().max(80).nullable().optional(),
        rationale: RATIONALE,
        sources: CITED.optional().describe("Required for add and parts"),
      },
      annotations: PROPOSE,
    },
    ({ batchId, action, item, recipeId, parts, remove, order, label, rationale, sources }) => {
      if (action === "reorder") {
        if (!item || !order) return out("Error: reorder needs item and order", true);
        return file(batchId, "recipe.reorder", item, { order }, rationale, sources);
      }
      if (!sources?.length) return out(`Error: ${action} needs the sources behind it`, true);
      if (action === "add") {
        if (!item || !parts?.length) return out("Error: add needs item and parts", true);
        return file(batchId, "recipe.add", item, defined({ parts, label }), rationale, sources);
      }
      if (!recipeId) return out("Error: parts needs recipeId", true);
      if (!parts?.length && !remove?.length) return out("Error: nothing to change", true);
      return file(batchId, "recipe.parts", recipeId, defined({ add: parts, remove }), rationale, sources);
    },
  );

  server.registerTool(
    "kb_propose_theme_members",
    {
      title: "Propose a theme's members",
      description: [
        "Class C. Add or remove members of a Combine theme (the theme's closure applies, as in the theme builder). Every membership change bumps the theme's collection version, so players at 100% drop below it: the report counts them.",
        "Put a new item's membership in the batch that publishes it, so the version bumps once.",
      ].join("\n"),
      inputSchema: {
        batchId: BATCH,
        theme: CODE,
        add: z.array(ITEM).max(200).optional(),
        remove: z.array(ITEM).max(200).optional(),
        rationale: RATIONALE,
        read: READ,
      },
      annotations: PROPOSE,
    },
    ({ batchId, theme, add, remove, rationale, read }) => {
      if (!add?.length && !remove?.length) return out("Error: nothing to change", true);
      return file(batchId, "theme.members", theme, defined({ add, remove }), rationale, read);
    },
  );

  /* -------------------------------------------------- approve: local only (6.5) */

  if (api.target.name === "local") {
    server.registerTool(
      "kb_proposal_approve",
      {
        title: "Approve proposals (local only)",
        description:
          "LOCAL STACK ONLY, for tests and local experiments: approve proposals of a batch, as the reviewer would at /admin/kb. Never use it to bypass review of real work: file it and let the owner approve. Production has no such tool.",
        inputSchema: {
          batchId: UUID,
          proposals: z.array(z.object({ id: UUID, revision: z.number().int().min(1) })).min(1).max(200),
          impactKey: z.string().max(64).optional().describe("The key of the kb_batch_impact report, needed when it has warnings"),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      ({ batchId, proposals, impactKey }) =>
        run(() => api.request("POST", `/api/admin/kb/batches/${batchId}/approve`, { body: defined({ proposals, impactKey }) })),
    );
  }
}
