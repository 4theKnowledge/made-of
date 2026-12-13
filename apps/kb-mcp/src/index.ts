#!/usr/bin/env node
/**
 * Made Of knowledge-base MCP server, stdio (T-0687). Started by Claude Code
 * from the repo's .mcp.json. Design and rules:
 * docs/12_12_2026-KB-MCP-PLAYBOOK.md.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { AdminClient } from "./client";
import { loadTarget } from "./config";
import { registerTools } from "./tools";
import { registerProposeTools } from "./propose-tools";

const INSTRUCTIONS = `Tools for auditing the Made Of knowledge base (items, recipes, links, evidence, sources, themes, pictograms) and proposing changes to it.
Rules (docs/12_12_2026-KB-MCP-PLAYBOOK.md): you never change the knowledge base. Every change is a proposal in a batch (kb_batch_new, then the kb_propose_* tools); an admin approves or rejects it at /admin/kb. You may revise and withdraw your own proposals freely. Read rejected proposals' notes (kb_proposals_list) before filing similar work.
Neutral proposals (class N: evidence, sources, facts, names, notes, labels, pictograms) change nothing players can do. Play-affecting ones (class L: item-level links and confidence; class C: new items, publishing, archiving, tier and kind, recipes, theme membership) are approved against the batch's impact report: run kb_batch_impact before asking for review, and fix anything blocking. Recipe and link changes must cite sources. New items are drafts until published. There are no deletes, and nothing touches canaries.
Canary links (isCanary) are deliberate false links that prove copying: never cite them as fact, never add evidence to them, never write their details into docs, changelogs or commits.
Results start with the target the server talks to.`;

async function main() {
  const target = loadTarget();
  const server = new McpServer({ name: "made-of-kb", version: "0.1.0" }, { instructions: INSTRUCTIONS });
  const api = new AdminClient(target);
  registerTools(server, api);
  registerProposeTools(server, api);
  await server.connect(new StdioServerTransport());
}

main().catch((e) => {
  console.error(`made-of-kb: ${(e as Error).message}`);
  process.exit(1);
});
