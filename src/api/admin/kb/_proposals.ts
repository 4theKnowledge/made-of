/**
 * Shared bits of the knowledge-base proposal routes (T-0689): the signed-in
 * admin as an Actor, JSON shapes, and error answers.
 */

import { adminSessionFor, adminTokenOf } from "@/lib/admin-guard";
import { clientOf, type Actor } from "@/lib/kb-proposals/engine";
import type { OpError } from "@/lib/kb-ops/ops";
import type { schema } from "@/db/client";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The admin behind the request, or the gate's refusal. */
export async function actorFor(req: Request): Promise<{ actor: Actor; denied: null } | { actor: null; denied: Response }> {
  const { session, denied } = await adminSessionFor(req);
  if (denied) return { actor: null, denied };
  return { actor: { userId: session.user.id, client: clientOf(req), tokenId: adminTokenOf(session)?.id ?? null }, denied: null };
}

export const opErrorResponse = (e: OpError): Response =>
  Response.json({ error: e.error, message: e.message }, { status: e.status });

type ProposalRow = typeof schema.kbProposals.$inferSelect;
type BatchRow = typeof schema.kbProposalBatches.$inferSelect;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function proposalJson(p: ProposalRow) {
  return {
    id: p.id,
    batchId: p.batchId,
    seq: p.seq,
    op: p.op,
    target: p.target,
    payload: p.payload as Record<string, unknown>,
    expected: p.expected as Record<string, unknown>,
    playClass: p.playClass,
    rationale: p.rationale,
    sources: p.sources,
    status: p.status,
    statusReason: p.statusReason,
    revision: p.revision,
    client: p.client,
    reviewNote: p.reviewNote,
    reviewedAt: iso(p.reviewedAt),
    appliedAt: iso(p.appliedAt),
    revertOf: p.revertOf,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export function batchJson(b: BatchRow) {
  return {
    id: b.id,
    title: b.title,
    taskId: b.taskId,
    summary: b.summary,
    client: b.client,
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
    dependsOn: b.dependsOn,
    closedAt: iso(b.closedAt),
  };
}
