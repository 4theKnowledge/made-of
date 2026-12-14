/**
 * Starts the server over stdio, as Claude Code does, and calls tools
 * against the local stack. Skipped when the dev server isn't up.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const origin = process.env.KB_API_ORIGIN ?? "http://localhost:3000";
const up = await fetch(`${origin}/api/health`).then((r) => r.ok, () => false);

describe.skipIf(!up)("kb-mcp over stdio (local stack)", () => {
  const client = new Client({ name: "smoke", version: "0" });
  const text = (r: unknown) => (r as { content: Array<{ text: string }> }).content[0].text;

  beforeAll(async () => {
    await client.connect(
      new StdioClientTransport({
        command: resolve(here, "../node_modules/.bin/tsx"),
        args: [resolve(here, "index.ts")],
        env: { ...(process.env as Record<string, string>), KB_API_ORIGIN: origin },
      }),
    );
  });
  afterAll(() => client.close());

  it("has the read tools, all read-only; every other tool only files proposals", async () => {
    const { tools } = await client.listTools();
    const reads = tools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name);
    expect(reads.sort()).toEqual(
      [
        "kb_audit",
        "kb_batch_get",
        "kb_batch_impact",
        "kb_batches_list",
        "kb_proposals_list",
        "kb_item_get",
        "kb_item_search",
        "kb_items_lookup",
        "kb_kinds_list",
        "kb_link_evidence_get",
        "kb_pictogram_style",
        "kb_source_search",
        "kb_theme_summary",
        "kb_themes_list",
      ].sort(),
    );
    expect(tools.every((t) => t.annotations?.destructiveHint === false)).toBe(true);
    // Writes are proposals (Phase 3 and 4): nothing changes until an admin
    // approves. kb_proposal_approve exists against the local stack only.
    // Batch edit and close touch only the batch record (T-0771).
    const writes = tools.filter((t) => t.annotations?.readOnlyHint !== true).map((t) => t.name);
    expect(writes.filter((n) => !/^kb_(propose_[a-z_]+|batch_(new|edit|close)|proposal_(revise|withdraw|approve))$/.test(n))).toEqual([]);
    expect(tools.map((t) => t.name).filter((n) => /delete|apply|force/.test(n))).toEqual([]);
  });

  it("searches, reads an item and runs an audit", async () => {
    const search = text(await client.callTool({ name: "kb_item_search", arguments: { q: "water", status: "live" } }));
    expect(search.split("\n")[0]).toBe(`Target: local (${origin})`);
    const { items } = JSON.parse(search.split("\n").slice(1).join("\n")) as { items: Array<{ slug: string }> };
    expect(items.length).toBeGreaterThan(0);

    const item = JSON.parse(text(await client.callTool({ name: "kb_item_get", arguments: { slug: items[0].slug } })).split("\n").slice(1).join("\n"));
    expect(item.item.slug).toBe(items[0].slug);

    const audit = JSON.parse(
      text(await client.callTool({ name: "kb_audit", arguments: { audit: "promotions", limit: 3 } })).split("\n").slice(1).join("\n"),
    );
    expect(audit.audit).toBe("promotions");
    expect(audit.findings.length).toBeLessThanOrEqual(3);
  });

  it("reports an unknown item as a tool error, not a crash", async () => {
    const r = (await client.callTool({ name: "kb_item_get", arguments: { slug: "no-such-item-xyz" } })) as { isError?: boolean };
    expect(r.isError).toBe(true);
  });
});
