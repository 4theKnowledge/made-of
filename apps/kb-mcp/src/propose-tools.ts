/**
 * Proposal tools (Phase 3, playbook 6.3 to 6.5). Agents never write to the
 * knowledge base: every change is filed as a proposal in a batch, and an
 * admin approves or rejects it at /admin/kb. Filing writes nothing; the
 * server checks the proposal (target exists, sources exist, the pictogram
 * sanitises, it changes something) and records the values it replaces.
 *
 * Each propose tool takes the batch, the change and a rationale. Revise and
 * withdraw act only on proposals this client filed.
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

const BATCH = UUID.describe("The batch from kb_batch_new");
const RATIONALE = z.string().min(10).max(2000).describe("Why, in plain words: what you read and why this is better");
const READ = z.array(SOURCE_CODE).max(20).optional().describe("Source codes you read for this (optional)");

/** Filing a proposal changes nothing in the knowledge base. */
const PROPOSE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

type Result = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

export function registerProposeTools(server: McpServer, api: AdminClient): void {
  const header = `Target: ${api.target.name} (${api.target.origin})`;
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
  const nonEmpty = (o: Record<string, unknown>) => {
    if (!Object.keys(o).length) throw new Error("nothing to change");
    return o;
  };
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
      description:
        "Start a batch for one piece of work, tied to its pm task. Keep a batch to one kind of change (say, evidence for twenty links) so it can be reviewed in one sitting. Every proposal tool files into a batch.",
      inputSchema: {
        title: z.string().min(3).max(200),
        taskId: z.string().regex(/^T-\d{4,}$/).optional().describe("The pm task, e.g. T-0700"),
        summary: z.string().max(2000).optional().describe("What the batch is for, for the reviewer"),
      },
      annotations: PROPOSE,
    },
    (body) => run(() => api.request("POST", "/api/admin/kb/batches", { body: defined(body) })),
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
        "Change an open, stale or failed proposal you filed: its payload (same shape the propose tool sent, as an object), target, rationale or sources. It is re-checked, what it replaces is captured again, and it goes back to open.",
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
      run(() => api.request("PATCH", `/api/admin/kb/proposals/${proposalId}`, { body: nonEmpty(defined(fields)) })),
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
        "Class N (neutral). Without evidenceId: a new evidence entry on linkId. With evidenceId: correct that entry (only the fields you give; sources replaces the list).",
        "Cite sources by code: existing ones (kb_source_search) or ones proposed earlier in the same batch (kb_propose_source). The reviewer approves them together.",
        "Only cite what you have read: you must have fetched the page or found the book, and the summary must say in plain words what that source says about this link. Record disagreement with stance contradicts. Canary links refuse evidence.",
      ].join("\n"),
      inputSchema: {
        batchId: BATCH,
        linkId: UUID.optional(),
        evidenceId: UUID.optional(),
        type: EVIDENCE_TYPE.optional(),
        stance: z.enum(["supports", "contradicts"]).optional(),
        summary: z.string().min(10).max(2000).optional(),
        sources: z.array(SOURCE_CODE).min(1).max(10).optional(),
        rationale: RATIONALE,
      },
      annotations: PROPOSE,
    },
    async ({ batchId, linkId, evidenceId, rationale, ...fields }) => {
      if (!!linkId === !!evidenceId) return out("Error: give linkId (new entry) or evidenceId (correction), not both", true);
      if (linkId) {
        const missing = (["type", "stance", "summary", "sources"] as const).filter((k) => fields[k] === undefined);
        if (missing.length) return out(`Error: a new entry needs ${missing.join(", ")}`, true);
        return file(batchId, "evidence.add", linkId, fields, rationale, fields.sources);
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
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      ({ batchId, proposals }) =>
        run(() => api.request("POST", `/api/admin/kb/batches/${batchId}/approve`, { body: { proposals } })),
    );
  }
}
