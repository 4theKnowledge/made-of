/**
 * Server-side loaders for the /admin/kb cockpit (T-0689): the same shapes
 * the proposal routes answer with.
 */

import { getBatch, listProposals } from "@/lib/kb-proposals/engine";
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
): Promise<{ batch: BatchJson; proposals: ProposalView[]; sources: Record<string, SourceView>; items: Record<string, ItemName> } | null> {
  const found = await getBatch(id);
  if (!found) return null;
  return { batch: batchJson(found.batch), ...(await withViews(found.proposals)) };
}

export async function loadHistory(limit = 100) {
  const rows = await listProposals({ status: ["applied", "rejected", "withdrawn"], limit });
  return withViews(rows);
}
