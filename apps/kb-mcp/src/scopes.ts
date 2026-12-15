/**
 * Which token scope each tool needs (playbook 4.4, T-0690). Against
 * production the server registers only the tools its token's scopes allow:
 * with `kb:read` alone, no proposal tool appears. A tool missing from this
 * map is a programming error and fails the start (default deny); the
 * server's own scope list (src/lib/admin-tokens.ts) is the real lock.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export type Scope = "kb:read" | "kb:audit" | "kb:propose";

const READ: Scope = "kb:read";
const PROPOSE: Scope = "kb:propose";

export const TOOL_SCOPES: Record<string, Scope | "local"> = {
  kb_item_search: READ,
  kb_items_lookup: READ,
  kb_item_get: READ,
  kb_link_evidence_get: READ,
  kb_source_search: READ,
  kb_kinds_list: READ,
  kb_themes_list: READ,
  kb_theme_summary: READ,
  kb_pictogram_style: READ,
  kb_audit: "kb:audit",
  kb_batches_list: READ,
  kb_batch_get: READ,
  kb_proposals_list: READ,
  kb_batch_impact: READ,
  kb_batch_new: PROPOSE,
  kb_batch_edit: PROPOSE,
  kb_batch_close: PROPOSE,
  kb_proposal_revise: PROPOSE,
  kb_proposal_withdraw: PROPOSE,
  kb_propose_item_text: PROPOSE,
  kb_propose_fact_confirm: PROPOSE,
  kb_propose_item_subkind: PROPOSE,
  kb_propose_subkind: PROPOSE,
  kb_propose_kind_text: PROPOSE,
  kb_propose_item_rename: PROPOSE,
  kb_propose_link_note: PROPOSE,
  kb_propose_recipe_label: PROPOSE,
  kb_propose_evidence: PROPOSE,
  kb_propose_source: PROPOSE,
  kb_propose_pictogram: PROPOSE,
  kb_propose_link: PROPOSE,
  kb_propose_confidence: PROPOSE,
  kb_propose_item: PROPOSE,
  kb_propose_publish: PROPOSE,
  kb_propose_archive: PROPOSE,
  kb_propose_item_structure: PROPOSE,
  kb_propose_recipe: PROPOSE,
  kb_propose_theme_members: PROPOSE,
  kb_proposal_approve: "local",
};

/**
 * A view of `server` that registers a tool only when `allowed(scope)`.
 * Locally every scope is allowed (`local` tools included); in production
 * the token's scopes decide and `local` tools never register.
 */
export function scopedServer(server: McpServer, allowed: (scope: Scope | "local") => boolean): McpServer {
  return new Proxy(server, {
    get(target, prop, receiver) {
      if (prop !== "registerTool") return Reflect.get(target, prop, receiver);
      return (name: string, ...rest: unknown[]) => {
        const scope = TOOL_SCOPES[name];
        if (!scope) throw new Error(`kb-mcp: tool ${name} has no scope in src/scopes.ts`);
        if (!allowed(scope)) return undefined;
        return (target.registerTool as (...a: unknown[]) => unknown).call(target, name, ...rest);
      };
    },
  });
}
