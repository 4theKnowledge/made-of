/**
 * Phase 3 and 4 exit checks (playbook section 10): over stdio against the
 * local stack, an agent files a batch of neutral proposals and nothing
 * changes; approving it (the local-only tool) applies all of it with the
 * player's Combine run still active. A play-affecting batch is filed, its
 * impact report read, and it is approved with the report's key. Restores
 * what it changed and removes what it added. Skipped when the stack is
 * down.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lit, player, sql } from "./test-stack";

const here = dirname(fileURLToPath(import.meta.url));
const origin = process.env.KB_API_ORIGIN ?? "http://localhost:3000";
const up = await fetch(`${origin}/api/health`).then((r) => r.ok, () => false);

type Proposal = { id: string; revision: number; status: string; op: string };

describe.skipIf(!up)("proposals over stdio (local stack)", () => {
  const mcp = new Client({ name: "proposals", version: "0" });
  const tag = randomBytes(4).toString("hex");
  const code = `src:kbmcp-test-${tag}`;
  let p: Awaited<ReturnType<typeof player>>;
  let runId: string;
  let item: { id: string; fact: string; name: string; pictogram: string };
  let link: { id: string; note: string | null };
  let recipe: { id: string; label: string | null };
  let batchId: string;

  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await mcp.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    const text = r.content[0].text;
    expect(r.isError, `${name}: ${text}`).toBeFalsy();
    return JSON.parse(text.split("\n")[1]);
  };
  const filed: Proposal[] = [];
  const propose = async (name: string, args: Record<string, unknown>) => {
    const { proposal } = await call(name, { batchId, rationale: `kb-mcp proposal test ${tag}`, ...args });
    expect(proposal.status).toBe("open");
    filed.push(proposal);
    return proposal as Proposal;
  };
  const fact = () => sql(`select fact from items where id = ${lit(item.id)}`)[0][0];

  beforeAll(async () => {
    await mcp.connect(
      new StdioClientTransport({
        command: resolve(here, "../node_modules/.bin/tsx"),
        args: [resolve(here, "index.ts")],
        env: { ...(process.env as Record<string, string>), KB_API_ORIGIN: origin },
      }),
    );
    p = await player(origin);
    const start = await p.call("POST", "/api/combine/runs/start", { mode: "endless", theme: "everything" });
    expect(start.status).toBe(200);
    runId = ((await start.json()) as { runId: string }).runId;
    const [[id, f, name, pictogram]] = sql(
      "select id, fact, name, coalesce(pictogram, '') from items where status = 'live' and not is_canary order by name limit 1",
    );
    item = { id, fact: f, name, pictogram };
    const [[linkId, note]] = sql("select id, coalesce(note, '') from links where not is_canary order by id limit 1");
    link = { id: linkId, note: note || null };
    const [[recipeId, label]] = sql("select id, coalesce(label, '') from recipes order by id limit 1");
    recipe = { id: recipeId, label: label || null };
  });

  afterAll(async () => {
    // Undo through a second approved batch, so the live snapshot reloads
    // with the original values; then remove what was added.
    const undo = (await call("kb_batch_new", { title: `kb-mcp test undo ${tag}` })).batch.id as string;
    const back: Proposal[] = [];
    const tryFile = async (name: string, args: Record<string, unknown>) => {
      const r = (await mcp.callTool({ name, arguments: { batchId: undo, rationale: `kb-mcp proposal test undo ${tag}`, ...args } })) as {
        content: Array<{ text: string }>;
        isError?: boolean;
      };
      if (!r.isError) back.push(JSON.parse(r.content[0].text.split("\n")[1]).proposal);
    };
    await tryFile("kb_propose_item_text", { itemId: item.id, fact: item.fact });
    await tryFile("kb_propose_item_rename", { itemId: item.id, name: item.name });
    await tryFile("kb_propose_link_note", { linkId: link.id, note: link.note });
    await tryFile("kb_propose_recipe_label", { recipeId: recipe.id, label: recipe.label });
    await tryFile("kb_propose_pictogram", { target: "item", id: item.id, svg: item.pictogram || null, dryRun: false });
    if (back.length) await call("kb_proposal_approve", { batchId: undo, proposals: back.map((x) => ({ id: x.id, revision: x.revision })) });
    sql(`delete from link_evidence where id in (select evidence_id from evidence_sources es join sources s on s.id = es.source_id where s.code = ${lit(code)})`);
    sql(`delete from sources where code = ${lit(code)}`);
    sql(`delete from combine_runs where id = ${lit(runId)}`);
    sql(`delete from kb_proposal_batches where title like ${lit(`%${tag}%`)}`);
    await p.del();
    await mcp.close();
  });

  it("has the proposal tools and no direct write tool", async () => {
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    for (const n of [
      "kb_batch_new",
      "kb_batches_list",
      "kb_batch_get",
      "kb_proposals_list",
      "kb_proposal_revise",
      "kb_proposal_withdraw",
      "kb_propose_item_text",
      "kb_propose_fact_confirm",
      "kb_propose_item_subkind",
      "kb_propose_subkind",
      "kb_propose_kind_text",
      "kb_propose_item_rename",
      "kb_propose_link_note",
      "kb_propose_recipe_label",
      "kb_propose_evidence",
      "kb_propose_source",
      "kb_propose_pictogram",
      "kb_proposal_approve",
      "kb_batch_impact",
      "kb_propose_link",
      "kb_propose_confidence",
      "kb_propose_item",
      "kb_propose_publish",
      "kb_propose_archive",
      "kb_propose_item_structure",
      "kb_propose_recipe",
      "kb_propose_theme_members",
    ]) {
      expect(names).toContain(n);
    }
    for (const gone of ["kb_item_edit_text", "kb_item_rename", "kb_link_note", "kb_recipe_label", "kb_evidence_add", "kb_source_add", "kb_pictogram_set"]) {
      expect(names).not.toContain(gone);
    }
  });

  it("filing changes nothing; approving applies the batch and ends no run", async () => {
    batchId = (await call("kb_batch_new", { title: `kb-mcp test ${tag}`, taskId: "T-0689" })).batch.id;
    const newFact = `${item.fact} (kb-mcp test ${tag})`;
    await propose("kb_propose_item_text", { itemId: item.id, fact: newFact });
    await propose("kb_propose_item_rename", { itemId: item.id, name: `${item.name} kbtest` });
    await propose("kb_propose_link_note", { linkId: link.id, note: `kb-mcp test ${tag}` });
    await propose("kb_propose_recipe_label", { recipeId: recipe.id, label: `kb-mcp test ${tag}` });
    await propose("kb_propose_source", { action: "add", code, kind: "encyclopedia", title: "kb-mcp test source", url: "https://example.test/a" });
    const ev = await propose("kb_propose_evidence", {
      linkId: link.id,
      type: "process",
      stance: "supports",
      summary: `kb-mcp test ${tag}: the source says this link holds.`,
      sources: [code],
    });
    const dry = JSON.parse(
      ((await mcp.callTool({ name: "kb_propose_pictogram", arguments: { batchId, target: "item", id: item.id, svg: '<circle class="b" cx="16" cy="16" r="8"/>', rationale: "dry run only" } })) as {
        content: Array<{ text: string }>;
      }).content[0].text.split("\n")[1],
    );
    expect(dry.sanitised).toContain("circle");
    await propose("kb_propose_pictogram", { target: "item", id: item.id, svg: dry.sanitised, dryRun: false });

    // Nothing has changed yet.
    expect(fact()).toBe(item.fact);
    expect(sql(`select count(*) from sources where code = ${lit(code)}`)[0][0]).toBe("0");

    // Revise one, then approve the lot at the revisions we hold.
    const revised = (await call("kb_proposal_revise", { proposalId: ev.id, rationale: `revised: kb-mcp proposal test ${tag}` })).proposal as Proposal;
    expect(revised.revision).toBe(2);
    const picks = filed.map((x) => (x.id === ev.id ? revised : x)).map((x) => ({ id: x.id, revision: x.revision }));
    const { outcomes } = await call("kb_proposal_approve", { batchId, proposals: picks });
    expect(outcomes.map((o: { status: string }) => o.status)).toEqual(filed.map(() => "applied"));

    expect(fact()).toBe(newFact);
    expect(sql(`select status from combine_runs where id = ${lit(runId)}`)[0][0]).toBe("active");
  });

  it("refuses markup the sanitiser rejects, before sending it", async () => {
    const r = (await mcp.callTool({
      name: "kb_propose_pictogram",
      arguments: { batchId, target: "item", id: item.id, svg: "<script>alert(1)</script>", dryRun: false, rationale: "should be refused" },
    })) as { isError?: boolean };
    expect(r.isError).toBe(true);
  });

  it("a play-affecting batch: its impact report over stdio, approved with the report's key", async () => {
    const [[source]] = sql("select code from sources order by code limit 1");
    // Two live items with no item-level link between them.
    const [[from, to]] = sql(
      `select a.id, b.id from items a, items b where a.status = 'live' and b.status = 'live' and not a.is_canary and not b.is_canary and a.id < b.id
       and not exists (select 1 from links l where l.item_id = a.id and l.target_item_id = b.id) order by a.name, b.name limit 1`,
    );
    const play = (await call("kb_batch_new", { title: `kb-mcp play test ${tag}`, taskId: "T-0695" })).batch.id as string;
    const missing = (await mcp.callTool({
      name: "kb_propose_link",
      arguments: { batchId: play, action: "add", from, type: "n", to, rationale: `kb-mcp play test ${tag}` },
    })) as { isError?: boolean };
    expect(missing.isError).toBe(true);
    const { proposal } = await call("kb_propose_link", {
      batchId: play,
      action: "add",
      from,
      type: "n",
      to,
      rationale: `kb-mcp play test ${tag}`,
      sources: [source],
    });
    expect(proposal.playClass).toBe("L");

    // Compact by default (U10): counts, and only what wouldn't apply.
    const { report, counts, notApplied } = await call("kb_batch_impact", { batchId: play });
    expect(counts).toEqual({ applied: 1 });
    expect(notApplied).toEqual([]);
    const { outcomes } = await call("kb_batch_impact", { batchIds: [play], full: true });
    expect(outcomes[0].status).toBe("applied");
    expect(report.blocking).toEqual([]);
    expect(report.runs).toEqual([]);
    expect(sql(`select count(*) from links where item_id = ${lit(from)} and target_item_id = ${lit(to)}`)[0][0]).toBe("0");

    const done = await call("kb_proposal_approve", {
      batchId: play,
      proposals: [{ id: proposal.id, revision: proposal.revision }],
      impactKey: report.key,
    });
    expect(done.invalidatedRuns).toBe(0);
    const [[linkId]] = sql(`select id from links where item_id = ${lit(from)} and target_item_id = ${lit(to)} and type = 'n'`);

    // And take it out again the same way.
    const undo = (await call("kb_propose_link", { batchId: play, action: "remove", linkId, rationale: `kb-mcp play test undo ${tag}` })).proposal;
    const undoReport = (await call("kb_batch_impact", { batchId: play, proposalIds: [undo.id] })).report;
    await call("kb_proposal_approve", { batchId: play, proposals: [{ id: undo.id, revision: undo.revision }], impactKey: undoReport.key });
    expect(sql(`select count(*) from links where id = ${lit(linkId)}`)[0][0]).toBe("0");
    expect(sql(`select status from combine_runs where id = ${lit(runId)}`)[0][0]).toBe("active");
  });
});
