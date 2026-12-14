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
import { scopedServer, type Scope } from "./scopes";

const INSTRUCTIONS = `Tools for auditing the Made Of knowledge base (items, recipes, links, evidence, sources, themes, pictograms) and proposing changes to it.
Rules (docs/12_12_2026-KB-MCP-PLAYBOOK.md; content rules in docs/runbooks/14_12_2026-KB-CONTENT-RULES.md): you never change the knowledge base. Every change is a proposal in a batch (kb_batch_new, then the kb_propose_* tools); an admin approves or rejects it at /admin/kb. You may revise and withdraw your own proposals freely. Read rejected proposals' notes (kb_proposals_list) before filing similar work.
Neutral proposals (class N: evidence, sources, facts, names, notes, labels, pictograms) change nothing players can do. Play-affecting ones (class L: item-level links and confidence; class C: new items, publishing, archiving, tier and kind, recipes, theme membership) are approved against the batch's impact report: run kb_batch_impact before asking for review, and fix anything blocking. Recipe and link changes must cite sources. New items are drafts until published. There are no deletes, and nothing touches canaries.
Canary links (isCanary) are deliberate false links that prove copying: never cite them as fact, never add evidence to them, never write their details into docs, changelogs or commits.
Results start with the target the server talks to.`;

const PROD_NOTE = `
Target: PRODUCTION (madeof.app), through an admin token. Only the tools its scopes allow are registered; approval happens only at /admin/kb, signed in.`;

async function main() {
  const target = loadTarget();
  const api = new AdminClient(target);
  let allowed: (scope: Scope | "local") => boolean = () => true;
  let instructions = INSTRUCTIONS;
  if (target.name === "prod") {
    // The tools come from the token's scopes (playbook 4.4).
    const { token } = await api.request<{ token: { scopes: Scope[] } | null }>("GET", "/api/admin/kb/tokens/me");
    const scopes = new Set(token?.scopes ?? []);
    allowed = (scope) => scope !== "local" && scopes.has(scope);
    instructions += PROD_NOTE;
  }
  const server = new McpServer({ name: target.name === "prod" ? "made-of-kb-prod" : "made-of-kb", version: "0.2.0" }, { instructions });
  const scoped = scopedServer(server, allowed);
  registerTools(scoped, api);
  registerProposeTools(scoped, api);
  await server.connect(new StdioServerTransport());
}

main().catch((e) => {
  console.error(`made-of-kb: ${(e as Error).message}`);
  process.exit(1);
});
