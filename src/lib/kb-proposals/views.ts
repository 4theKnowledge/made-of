/**
 * Proposals with their targets described (T-0689, T-0741): what the
 * /admin/kb cockpit and the app's KB screens show. Shared by the web
 * cockpit's loaders (src/app/admin/kb/data.ts) and GET /api/admin/kb/history.
 */

import { dependencyStatus, getBatch, listProposals } from "@/lib/kb-proposals/engine";
import { describeProposals, targetKey, type ItemName, type SourceView, type TargetView } from "@/lib/kb-proposals/describe";
import { KB_OPS } from "@/lib/kb-ops/ops";
import { batchJson, proposalJson } from "@/api/admin/kb/_proposals";

export type ProposalJson = ReturnType<typeof proposalJson>;
export type BatchJson = ReturnType<typeof batchJson>;
export interface ProposalView extends ProposalJson {
  view: TargetView;
  canRevert: boolean;
}

const blank = (target: string): TargetView => ({ title: target, detail: null, href: null, tile: null });

async function withViews(rows: Parameters<typeof proposalJson>[0][]) {
  const { targets, sources, items } = await describeProposals(rows);
  const proposals: ProposalView[] = rows.map((p) => ({
    ...proposalJson(p),
    view: targets[targetKey(p)] ?? blank(p.target),
    canRevert: p.status === "applied" && !!KB_OPS.get(p.op)?.inverse,
  }));
  return { proposals, sources, items };
}

export async function loadBatchView(
  id: string,
): Promise<{
  batch: BatchJson;
  dependencies: Awaited<ReturnType<typeof dependencyStatus>>;
  proposals: ProposalView[];
  sources: Record<string, SourceView>;
  items: Record<string, ItemName>;
} | null> {
  const found = await getBatch(id);
  if (!found) return null;
  return { batch: batchJson(found.batch), dependencies: await dependencyStatus(id), ...(await withViews(found.proposals)) };
}

/** What was decided, newest first: applied, rejected and withdrawn proposals. */
export async function loadHistory(limit = 100) {
  const rows = await listProposals({ status: ["applied", "rejected", "withdrawn"], limit });
  return withViews(rows);
}
