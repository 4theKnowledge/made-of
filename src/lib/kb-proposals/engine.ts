/**
 * Knowledge-base proposals (T-0689, KB playbook section 5). Agents never
 * write to the knowledge base: they file proposals here, and an admin
 * approves or rejects them at /admin/kb. Approval applies through the ops
 * in @/lib/kb-ops, in one transaction, with one snapshot reload.
 *
 * Phase 3 carries class N ops only, so approval ends no Combine run.
 */

import { and, asc, desc, eq, inArray, lt, max, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import type { KbProposalStatus } from "@/db/schema";
import { reloadSnapshot } from "@/graph/live";
import type { Tx } from "@/lib/kb-evidence";
import { KB_OPS, emptyContext, isOpError, sameValues, type OpContext, type OpError, type Values } from "@/lib/kb-ops/ops";

type Proposal = typeof schema.kbProposals.$inferSelect;
type Batch = typeof schema.kbProposalBatches.$inferSelect;

export const MAX_OPEN_PER_BATCH = 200;
/** Statuses an agent can still revise (and an admin reject). */
const REVISABLE: KbProposalStatus[] = ["open", "stale", "failed"];

export type Result<T> = T | OpError;
const fail = (error: string, message: string, status: number): OpError => ({ error, message, status });

/** Who is asking: the admin's user id and the client header (`kb-mcp`, or `web`). */
export interface Actor {
  userId: string;
  client: string;
}

export function clientOf(req: Request): string {
  const v = req.headers.get("x-made-of-client");
  return v && /^[a-z0-9-]{1,32}$/.test(v) ? v : "web";
}

/* ---------------------------------------------------------------- batches */

export async function createBatch(
  actor: Actor,
  input: { title: string; taskId?: string | null; summary?: string | null },
): Promise<Batch> {
  const [row] = await getDb()
    .insert(schema.kbProposalBatches)
    .values({
      title: input.title,
      taskId: input.taskId ?? null,
      summary: input.summary ?? null,
      client: actor.client,
      createdBy: actor.userId,
    })
    .returning();
  return row;
}

export interface BatchListing {
  id: string;
  title: string;
  taskId: string | null;
  summary: string | null;
  client: string;
  createdAt: string;
  updatedAt: string;
  counts: Record<KbProposalStatus, number>;
  classes: Record<string, number>;
  /** Every open proposal is class N: the inbox may approve it unopened. */
  allNeutral: boolean;
}

/** Batches newest first. `open`: those with a proposal still to decide
 *  (open, stale or failed). */
export async function listBatches(opts: { open: boolean; limit: number; before?: string | null }): Promise<BatchListing[]> {
  const db = getDb();
  const b = schema.kbProposalBatches;
  const p = schema.kbProposals;
  const pending = sql`exists (select 1 from ${p} where ${p.batchId} = ${b.id} and ${p.status} in ('open','stale','failed'))`;
  const batches = await db
    .select()
    .from(b)
    .where(and(opts.open ? pending : undefined, opts.before ? lt(b.createdAt, new Date(opts.before)) : undefined))
    .orderBy(opts.open ? asc(b.createdAt) : desc(b.createdAt))
    .limit(opts.limit);
  if (!batches.length) return [];
  const rows = await db
    .select({ batchId: p.batchId, status: p.status, playClass: p.playClass, n: sql<number>`count(*)::int` })
    .from(p)
    .where(inArray(p.batchId, batches.map((x) => x.id)))
    .groupBy(p.batchId, p.status, p.playClass);
  return batches.map((x) => {
    const counts = { open: 0, withdrawn: 0, rejected: 0, applied: 0, stale: 0, failed: 0 } as Record<KbProposalStatus, number>;
    const classes: Record<string, number> = {};
    let openNonNeutral = 0;
    for (const r of rows.filter((r) => r.batchId === x.id)) {
      counts[r.status] += r.n;
      if (r.status === "open") {
        classes[r.playClass] = (classes[r.playClass] ?? 0) + r.n;
        if (r.playClass !== "N") openNonNeutral += r.n;
      }
    }
    return {
      id: x.id,
      title: x.title,
      taskId: x.taskId,
      summary: x.summary,
      client: x.client,
      createdAt: x.createdAt.toISOString(),
      updatedAt: x.updatedAt.toISOString(),
      counts,
      classes,
      allNeutral: counts.open > 0 && openNonNeutral === 0,
    };
  });
}

export async function getBatch(id: string): Promise<{ batch: Batch; proposals: Proposal[] } | null> {
  const db = getDb();
  const [batch] = await db.select().from(schema.kbProposalBatches).where(eq(schema.kbProposalBatches.id, id)).limit(1);
  if (!batch) return null;
  const proposals = await db
    .select()
    .from(schema.kbProposals)
    .where(eq(schema.kbProposals.batchId, id))
    .orderBy(asc(schema.kbProposals.seq));
  return { batch, proposals };
}

/* -------------------------------------------------------------- proposals */

/** What open proposals before `seq` in the batch will add. */
async function contextBefore(db: Tx | ReturnType<typeof getDb>, batchId: string, seq: number | null): Promise<OpContext> {
  const ctx = emptyContext();
  const rows = await db
    .select({ target: schema.kbProposals.target, seq: schema.kbProposals.seq })
    .from(schema.kbProposals)
    .where(
      and(
        eq(schema.kbProposals.batchId, batchId),
        eq(schema.kbProposals.op, "source.add"),
        inArray(schema.kbProposals.status, REVISABLE),
      ),
    );
  for (const r of rows) if (seq === null || r.seq < seq) ctx.pendingSources.add(r.target);
  return ctx;
}

export interface FileInput {
  op: string;
  target: string;
  payload: unknown;
  rationale: string;
  sources?: string[];
}

async function validate(
  db: ReturnType<typeof getDb>,
  input: { op: string; target: string; payload: unknown },
  ctx: OpContext,
): Promise<Result<{ payload: Values; expected: Values; playClass: Proposal["playClass"] }>> {
  const spec = KB_OPS.get(input.op);
  if (!spec) return fail("unknown_op", `unknown op ${input.op}`, 400);
  const parsed = spec.payload.safeParse(input.payload);
  if (!parsed.success) {
    return fail(
      "invalid_payload",
      parsed.error.issues.map((i) => `${i.path.map(String).join(".") || "(payload)"}: ${i.message}`).join("; "),
      400,
    );
  }
  const checked = await spec.check(db, input.target, parsed.data, ctx);
  if (isOpError(checked)) return checked;
  return { ...checked, playClass: spec.playClass };
}

export async function fileProposal(actor: Actor, batchId: string, input: FileInput): Promise<Result<Proposal>> {
  const db = getDb();
  const [batch] = await db
    .select({ id: schema.kbProposalBatches.id })
    .from(schema.kbProposalBatches)
    .where(eq(schema.kbProposalBatches.id, batchId))
    .limit(1);
  if (!batch) return fail("not_found", "batch not found", 404);
  const [{ open }] = await db
    .select({ open: sql<number>`count(*)::int` })
    .from(schema.kbProposals)
    .where(and(eq(schema.kbProposals.batchId, batchId), inArray(schema.kbProposals.status, REVISABLE)));
  if (open >= MAX_OPEN_PER_BATCH) {
    return fail("batch_full", `a batch holds at most ${MAX_OPEN_PER_BATCH} open proposals; start another`, 409);
  }
  const v = await validate(db, input, await contextBefore(db, batchId, null));
  if (isOpError(v)) return v;

  // seq is unique per batch; retry once if two filings race.
  for (let attempt = 0; ; attempt++) {
    const [{ top }] = await db
      .select({ top: max(schema.kbProposals.seq) })
      .from(schema.kbProposals)
      .where(eq(schema.kbProposals.batchId, batchId));
    try {
      const [row] = await db
        .insert(schema.kbProposals)
        .values({
          batchId,
          seq: (top ?? 0) + 1,
          op: input.op,
          target: input.target,
          payload: v.payload,
          expected: v.expected,
          playClass: v.playClass,
          rationale: input.rationale,
          sources: input.sources ?? [],
          client: actor.client,
          createdBy: actor.userId,
        })
        .returning();
      await touchBatch(batchId);
      return row;
    } catch (e) {
      if (attempt === 0 && e instanceof Error && /unique|duplicate/i.test(e.message)) continue;
      throw e;
    }
  }
}

async function touchBatch(batchId: string) {
  await getDb()
    .update(schema.kbProposalBatches)
    .set({ updatedAt: new Date() })
    .where(eq(schema.kbProposalBatches.id, batchId));
}

async function loadProposal(id: string): Promise<Proposal | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await getDb().select().from(schema.kbProposals).where(eq(schema.kbProposals.id, id)).limit(1);
  return row ?? null;
}
export { loadProposal as getProposal };

/** Change an open, stale or failed proposal. Recaptures what it replaces
 *  and puts it back to open at the next revision. Only the client that
 *  filed it may. */
export async function reviseProposal(
  actor: Actor,
  id: string,
  input: { target?: string; payload?: unknown; rationale?: string; sources?: string[] },
): Promise<Result<Proposal>> {
  const p = await loadProposal(id);
  if (!p) return fail("not_found", "proposal not found", 404);
  if (p.client !== actor.client) return fail("not_yours", `only ${p.client} may revise this proposal`, 403);
  if (!REVISABLE.includes(p.status)) return fail("not_revisable", `the proposal is ${p.status}`, 409);
  const db = getDb();
  const target = input.target ?? p.target;
  const v = await validate(db, { op: p.op, target, payload: input.payload ?? p.payload }, await contextBefore(db, p.batchId, p.seq));
  if (isOpError(v)) return v;
  const [row] = await db
    .update(schema.kbProposals)
    .set({
      target,
      payload: v.payload,
      expected: v.expected,
      rationale: input.rationale ?? p.rationale,
      sources: input.sources ?? p.sources,
      status: "open",
      statusReason: null,
      revision: p.revision + 1,
      updatedAt: new Date(),
    })
    .where(and(eq(schema.kbProposals.id, id), eq(schema.kbProposals.revision, p.revision)))
    .returning();
  if (!row) return fail("changed", "the proposal changed while revising; read it again", 409);
  await touchBatch(p.batchId);
  return row;
}

export async function withdrawProposal(actor: Actor, id: string): Promise<Result<Proposal>> {
  const p = await loadProposal(id);
  if (!p) return fail("not_found", "proposal not found", 404);
  if (p.client !== actor.client) return fail("not_yours", `only ${p.client} may withdraw this proposal`, 403);
  if (!REVISABLE.includes(p.status)) return fail("not_revisable", `the proposal is ${p.status}`, 409);
  const [row] = await getDb()
    .update(schema.kbProposals)
    .set({ status: "withdrawn", updatedAt: new Date() })
    .where(and(eq(schema.kbProposals.id, id), inArray(schema.kbProposals.status, REVISABLE)))
    .returning();
  if (!row) return fail("changed", "the proposal changed; read it again", 409);
  await touchBatch(p.batchId);
  return row;
}

/** Reject proposals of one batch with a note the agent will read. */
export async function rejectProposals(
  actor: Actor,
  batchId: string,
  ids: string[],
  note: string,
): Promise<Result<{ rejected: string[] }>> {
  const rows = await getDb()
    .update(schema.kbProposals)
    .set({ status: "rejected", reviewNote: note, reviewedBy: actor.userId, reviewedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(schema.kbProposals.batchId, batchId),
        inArray(schema.kbProposals.id, ids),
        inArray(schema.kbProposals.status, REVISABLE),
      ),
    )
    .returning({ id: schema.kbProposals.id });
  if (rows.length) await touchBatch(batchId);
  return { rejected: rows.map((r) => r.id) };
}

/* --------------------------------------------------------------- approval */

export interface ApplyOutcome {
  id: string;
  status: "applied" | "stale" | "failed";
  reason: string | null;
}

/**
 * Apply the named proposals of one batch, in batch order, in one
 * transaction. Each must be open at the revision the admin saw; otherwise
 * nothing is applied (409 `changed`). Per proposal: a value that changed
 * since it was filed marks it `stale`; a rule that now refuses it (a
 * source it cites was not added, the link became a canary) marks it
 * `failed`; the rest are written. One snapshot reload after, if anything
 * was written. No run ends: Phase 3 ops are all class N.
 */
export async function approveProposals(
  actor: Actor,
  batchId: string,
  picks: Array<{ id: string; revision: number }>,
): Promise<Result<{ outcomes: ApplyOutcome[] }>> {
  if (!picks.length) return fail("nothing_selected", "name at least one proposal", 400);
  const db = getDb();
  const want = new Map(picks.map((p) => [p.id, p.revision]));

  const result = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(schema.kbProposals)
      .where(and(eq(schema.kbProposals.batchId, batchId), inArray(schema.kbProposals.id, [...want.keys()])))
      .orderBy(asc(schema.kbProposals.seq))
      .for("update");
    const changed = picks
      .filter((p) => {
        const r = rows.find((x) => x.id === p.id);
        return !r || r.status !== "open" || r.revision !== p.revision;
      })
      .map((p) => p.id);
    if (changed.length) return fail("changed", `changed since you looked: ${changed.join(", ")}`, 409);

    const outcomes: ApplyOutcome[] = [];
    const now = new Date();
    for (const p of rows) {
      const spec = KB_OPS.get(p.op);
      let outcome: ApplyOutcome;
      if (!spec || spec.playClass !== "N") {
        outcome = { id: p.id, status: "failed", reason: `op ${p.op} can't be applied yet` };
      } else {
        const payload = p.payload as Values;
        const current = await spec.current(tx, p.target, payload);
        if (!current) outcome = { id: p.id, status: "failed", reason: "its target no longer exists" };
        else if (!sameValues(current, p.expected)) {
          outcome = { id: p.id, status: "stale", reason: "changed since it was filed; revise it to pick up the new values" };
        } else {
          const checked = await spec.check(tx, p.target, payload, emptyContext());
          if (isOpError(checked)) outcome = { id: p.id, status: "failed", reason: checked.message };
          else {
            await spec.apply(tx, p.target, payload);
            outcome = { id: p.id, status: "applied", reason: null };
          }
        }
      }
      outcomes.push(outcome);
      await tx
        .update(schema.kbProposals)
        .set({
          status: outcome.status,
          statusReason: outcome.reason,
          reviewedBy: actor.userId,
          reviewedAt: now,
          appliedAt: outcome.status === "applied" ? now : null,
          updatedAt: now,
        })
        .where(eq(schema.kbProposals.id, p.id));
      if (outcome.status === "applied") {
        await tx.insert(schema.adminAudit).values({
          userId: actor.userId,
          method: "APPLY",
          path: `kb:${p.op}`,
          targetId: p.target,
          status: 200,
          client: "kb-proposal",
          proposalId: p.id,
        });
      }
    }
    await tx
      .update(schema.kbProposalBatches)
      .set({ updatedAt: now })
      .where(eq(schema.kbProposalBatches.id, batchId));
    return { outcomes };
  });

  if (!isOpError(result) && result.outcomes.some((o) => o.status === "applied")) await reloadSnapshot();
  return result;
}

/**
 * Undo an applied edit: files the inverse (the values it replaced) in a
 * batch of its own and applies it at once, as the admin's own action.
 * Refuses when the values changed since, so it never clobbers a later
 * edit, and for ops with no inverse (adding evidence or a source).
 */
export async function revertProposal(actor: Actor, id: string): Promise<Result<{ batchId: string; proposal: Proposal }>> {
  const p = await loadProposal(id);
  if (!p) return fail("not_found", "proposal not found", 404);
  if (p.status !== "applied") return fail("not_applied", `the proposal is ${p.status}`, 409);
  const spec = KB_OPS.get(p.op);
  if (!spec?.inverse) return fail("no_inverse", `${p.op} can't be reverted; propose a correction instead`, 409);
  const db = getDb();
  const current = await spec.current(db, p.target, p.payload as Values);
  if (!current || !sameValues(current, p.payload)) {
    return fail("changed_since", "it has changed since this was applied; revert by hand", 409);
  }
  const batch = await createBatch(actor, { title: `Revert: ${p.op} on ${p.target}`, summary: `Undoes proposal ${p.id}` });
  const filed = await fileProposal(actor, batch.id, {
    op: p.op,
    target: p.target,
    payload: spec.inverse(p.payload as Values, p.expected as Values),
    rationale: `Revert of ${p.id}`,
  });
  if (isOpError(filed)) return filed;
  await db.update(schema.kbProposals).set({ revertOf: p.id }).where(eq(schema.kbProposals.id, filed.id));
  const applied = await approveProposals(actor, batch.id, [{ id: filed.id, revision: filed.revision }]);
  if (isOpError(applied)) return applied;
  const after = (await loadProposal(filed.id))!;
  return { batchId: batch.id, proposal: after };
}

/** Proposals by status, op, batch or target, newest first. */
export async function listProposals(opts: {
  status?: KbProposalStatus[];
  batchId?: string;
  op?: string;
  target?: string;
  limit: number;
  before?: string | null;
}): Promise<Proposal[]> {
  const p = schema.kbProposals;
  return getDb()
    .select()
    .from(p)
    .where(
      and(
        opts.status?.length ? inArray(p.status, opts.status) : undefined,
        opts.batchId ? eq(p.batchId, opts.batchId) : undefined,
        opts.op ? eq(p.op, opts.op) : undefined,
        opts.target ? eq(p.target, opts.target) : undefined,
        opts.before ? lt(p.updatedAt, new Date(opts.before)) : undefined,
      ),
    )
    .orderBy(desc(p.updatedAt))
    .limit(opts.limit);
}
