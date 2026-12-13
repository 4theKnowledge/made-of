# kb-mcp

An MCP server (stdio) that lets Claude Code audit the Made Of knowledge
base and propose changes to it for an admin to approve. Design, rules and phases:
[docs/12_12_2026-KB-MCP-PLAYBOOK.md](../../docs/12_12_2026-KB-MCP-PLAYBOOK.md).

It is an HTTP client of `/api/admin/*`, never a database client, so every
admin validator, the audit log and the snapshot reload keep applying. It
runs on your machine, started by Claude Code from the repo's `.mcp.json`.

## Set up

```bash
just up        # the compose stack (the MCP talks to http://localhost:3000)
just kb-mcp    # installs this package on the host, type-checks and tests it
```

Then restart Claude Code in the repo and approve the `made-of-kb` server.
It signs in through `POST /api/dev/login` with `DEV_LOGIN_KEY` and
`NEXT_PUBLIC_DEV_ADMIN_EMAIL` from the environment or `.env.local` (as
`just login` does), and only ever sends that key to a loopback origin.

It is its own package (not a root workspace) because the root's
`node_modules` lives in the compose volume, and Claude Code starts this on
the host.

## What's here

| Phase | Tools |
| --- | --- |
| 1 (built) | Reads: `kb_item_search`, `kb_item_get`, `kb_link_evidence_get`, `kb_source_search`, `kb_kinds_list`, `kb_themes_list`, `kb_theme_summary`, `kb_pictogram_style`. Audits: `kb_audit` (evidence, confidence, promotions, reachability, orphans, duplicates, pictograms, canaries, recipe-shape, ids). |
| 2 (retired) | Neutral write tools; replaced by Phase 3. |
| 3 (built) | Agents only propose. Batches and proposals: `kb_batch_new`, `kb_batches_list`, `kb_batch_get`, `kb_proposals_list`, `kb_proposal_revise`, `kb_proposal_withdraw`. Propose (class N): `kb_propose_item_text`, `kb_propose_item_rename`, `kb_propose_link_note`, `kb_propose_recipe_label`, `kb_propose_evidence`, `kb_propose_source`, `kb_propose_pictogram`. Local only: `kb_proposal_approve`. |
| 4 (built) | Play-affecting proposals, approved against the play-impact report. `kb_batch_impact` (a rolled-back dry run). Class L: `kb_propose_link`, `kb_propose_confidence`. Class C: `kb_propose_item`, `kb_propose_publish`, `kb_propose_archive`, `kb_propose_item_structure`, `kb_propose_recipe`, `kb_propose_theme_members`. Recipe and link changes cite sources; new items are drafts; nothing touches canaries. |
| 5 | Production through a propose-only token. |

Agents never write to the knowledge base. Every change is filed as a
proposal in a batch, and an admin approves or rejects it at `/admin/kb`
(playbook section 5). Filing writes nothing; approving applies the batch
in one transaction, through the same code the admin routes use.

Every request goes through the route allowlist in `src/allowlist.ts`: the
read and audit routes and the proposal routes, nothing else, each write
limited to its body keys, and approve only against the local stack. Every
request carries `x-made-of-client: kb-mcp`, which the audit log records.

The audits and item reads run in the app (`src/lib/kb-audit`,
`src/api/admin/kb/*`), so the graph work stays on the server.
