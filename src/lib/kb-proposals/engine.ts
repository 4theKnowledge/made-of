/**
 * Knowledge-base proposals (T-0689, KB playbook section 5). Agents never
 * write to the knowledge base: they file proposals here, and an admin
 * approves or rejects them at /admin/kb. Approval applies through the ops
 * in @/lib/kb-ops, in one transaction, with one snapshot reload.
 *
 * Class N ops (Phase 3) end no Combine run. Class L and C ops (T-0695)
 * are approved against the play-impact report (./impact): approval
 * recomputes it in its own transaction, refuses on a blocking result, and
 * needs the key of the report the admin saw when it has warnings. Runs end
 * only in the themes the report says change.
 */

import { and, asc, desc, eq, inArray, lt, max, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import type { KbProposalStatus } from "@/db/schema";
import { reloadSnapshot } from "@/graph/live";
import { invalidateRunsForThemes } from "@/combine/run-store";
import { resolveSourceCodes, type Tx } from "@/lib/kb-evidence";
import { KB_OPS, emptyContext, isOpError, sameValues, type OpContext, type OpError, type Values } from "@/lib/kb-ops/ops";
import { buildImpactReport, measureGraph, measurePreApply, type ImpactReport } from "./impact";

type Proposal = typeof schema.kbProposals.$inferSelect;
type Batch = typeof schema.kbProposalBatches.$inferSelect;

export const MAX_OPEN_PER_BATCH = 200;
/** Statuses an agent can still revise (and an admin reject). */
const REVISABLE: KbProposalStatus[] = ["open", "stale", "failed"];

export type Result<T> = T | OpError;
const fail = (error: string, message: string, status: number): OpError => ({ error, message, status });

/** Who is asking: the admin's user id, the client header (`kb-mcp`, or
 *  `web`), and the admin token the request came with (T-0690), if any. */
export interface Actor {
  userId: string;
  client: string;
  tokenId?: string | null;
}

/** Only a signed-in admin decides proposals; a token never may (T-0690).
 *  The token scope list already keeps tokens off these routes; this is the
 *  second lock. */
const tokenRefusal = (actor: Actor): OpError | null =>
  actor.tokenId ? fail("token_cannot_decide", "only a signed-in admin approves, rejects or reverts proposals", 403) : null;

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
  /** Proposals still to decide (open, stale, failed) by op (T-0760). */
  ops: Record<string, number>;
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
    .select({ batchId: p.batchId, status: p.status, playClass: p.playClass, op: p.op, n: sql<number>`count(*)::int` })
    .from(p)
    .where(inArray(p.batchId, batches.map((x) => x.id)))
    .groupBy(p.batchId, p.status, p.playClass, p.op);
  return batches.map((x) => {
    const counts = { open: 0, withdrawn: 0, rejected: 0, applied: 0, stale: 0, failed: 0 } as Record<KbProposalStatus, number>;
    const classes: Record<string, number> = {};
    const ops: Record<string, number> = {};
    let openNonNeutral = 0;
    for (const r of rows.filter((r) => r.batchId === x.id)) {
      counts[r.status] += r.n;
      if (r.status === "open" || r.status === "stale" || r.status === "failed") ops[r.op] = (ops[r.op] ?? 0) + r.n;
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
      ops,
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

/** What open proposals before `seq` in the batch will add: sources, and
 *  items (by id). */
async function contextBefore(db: Tx | ReturnType<typeof getDb>, batchId: string, seq: number | null): Promise<OpContext> {
  const ctx = emptyContext();
  const rows = await db
    .select({ op: schema.kbProposals.op, target: schema.kbProposals.target, payload: schema.kbProposals.payload, seq: schema.kbProposals.seq })
    .from(schema.kbProposals)
    .where(
      and(
        eq(schema.kbProposals.batchId, batchId),
        inArray(schema.kbProposals.op, ["source.add", ...CREATING_OPS]),
        inArray(schema.kbProposals.status, REVISABLE),
      ),
    );
  for (const r of rows) {
    if (seq !== null && r.seq >= seq) continue;
    if (r.op === "source.add") ctx.pendingSources.add(r.target);
    for (const id of KB_OPS.get(r.op)?.creates?.(r.target, r.payload as Values) ?? []) ctx.pendingItems.add(id);
  }
  return ctx;
}

const CREATING_OPS = [...KB_OPS.values()].filter((o) => o.creates).map((o) => o.op);

export interface FileInput {
  op: string;
  target: string;
  payload: unknown;
  rationale: string;
  sources?: string[];
}

async function validate(
  db: ReturnType<typeof getDb>,
  input: { op: string; target: string; payload: unknown; sources?: string[] },
  ctx: OpContext,
): Promise<Result<{ payload: Values; expected: Values; target: string; playClass: Proposal["playClass"] }>> {
  const spec = KB_OPS.get(input.op);
  if (!spec) return fail("unknown_op", `unknown op ${input.op}`, 400);
  if (spec.needsSources && !input.sources?.length) {
    return fail("sources_required", `${input.op} must cite the sources behind it (sources: [codes])`, 400);
  }
  if (input.sources?.length) {
    const { missing } = await resolveSourceCodes(db, input.sources);
    const unknown = missing.filter((c) => !ctx.pendingSources.has(c));
    if (unknown.length) return fail("unknown_source", `unknown sources: ${unknown.join(", ")}`, 400);
  }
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
  return { payload: checked.payload, expected: checked.expected, target: checked.target ?? input.target, playClass: spec.playClass };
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
          target: v.target,
          payload: v.payload,
          expected: v.expected,
          playClass: v.playClass,
          rationale: input.rationale,
          sources: input.sources ?? [],
          client: actor.client,
          createdBy: actor.userId,
          tokenId: actor.tokenId ?? null,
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
  const v = await validate(
    db,
    { op: p.op, target: input.target ?? p.target, payload: input.payload ?? p.payload, sources: input.sources ?? p.sources },
    await contextBefore(db, p.batchId, p.seq),
  );
  if (isOpError(v)) return v;
  const target = v.target;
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
  const refused = tokenRefusal(actor);
  if (refused) return refused;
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

/** Thrown to roll a transaction back with an answer. */
class Rollback extends Error {
  constructor(readonly value: unknown) {
    super("rollback");
  }
}

/** Apply proposal rows in seq order inside `tx`, recording each outcome.
 *  Per proposal: a value that changed since it was filed marks it `stale`;
 *  a rule that now refuses it (a source or item it relies on was not
 *  added, the link became a canary) marks it `failed`; the rest are
 *  written, each with an audit row. */
async function applyRows(tx: Tx, actor: Actor, rows: Proposal[], now: Date): Promise<ApplyOutcome[]> {
  const outcomes: ApplyOutcome[] = [];
  for (const p of rows) {
    const spec = KB_OPS.get(p.op);
    let outcome: ApplyOutcome;
    if (!spec) {
      outcome = { id: p.id, status: "failed", reason: `unknown op ${p.op}` };
    } else {
      const payload = p.payload as Values;
      const current = await spec.current(tx, p.target, payload);
      if (!current) outcome = { id: p.id, status: "failed", reason: "its target no longer exists, or what it relies on wasn't applied" };
      else if (!sameValues(current, p.expected)) {
        outcome = { id: p.id, status: "stale", reason: "changed since it was filed; revise it to pick up the new values" };
      } else {
        // Earlier proposals are written by now, so the database itself is the context.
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
        tokenId: p.tokenId,
      });
    }
  }
  return outcomes;
}

/** Apply `rows` and measure what that does to play, all inside `tx`. */
async function applyAndMeasure(
  tx: Tx,
  actor: Actor,
  rows: Proposal[],
  now: Date,
): Promise<{ outcomes: ApplyOutcome[]; report: ImpactReport }> {
  const asApplied = (r: Proposal) => ({ op: r.op, target: r.target, payload: r.payload as Values });
  const [before, pre] = await Promise.all([measureGraph(tx), measurePreApply(tx, rows.map(asApplied))]);
  const outcomes = await applyRows(tx, actor, rows, now);
  const applied = rows.filter((r) => outcomes.find((o) => o.id === r.id)?.status === "applied").map(asApplied);
  const after = await measureGraph(tx);
  const report = await buildImpactReport(tx, before, after, applied, pre);
  return { outcomes, report };
}

export interface ApproveResult {
  outcomes: ApplyOutcome[];
  /** For a selection with any class L or C proposal. */
  report: ImpactReport | null;
  invalidatedRuns: number;
}

export type ImpactRefusal = OpError & { report: ImpactReport };
export const isImpactRefusal = (e: unknown): e is ImpactRefusal => isOpError(e) && "report" in e;

/**
 * Apply the named proposals of one batch, in batch order, in one
 * transaction. Each must be open at the revision the admin saw; otherwise
 * nothing is applied (409 `changed`). With any class L or C proposal, the
 * impact report is computed on the result before it commits: a blocking
 * result rolls everything back (409 `impact_blocked`), and so does a report
 * with warnings whose key isn't the `impactKey` the admin approved (409
 * `impact_changed`, with the new report). After commit: one snapshot
 * reload and runs ended in the themes the report says change (banked
 * first). A changed daily difficulty is re-measured where it always is:
 * the next schedule build (nightly, or Regenerate), for the changed items
 * only.
 */
export async function approveProposals(
  actor: Actor,
  batchId: string,
  picks: Array<{ id: string; revision: number }>,
  opts: { impactKey?: string | null } = {},
): Promise<Result<ApproveResult> | ImpactRefusal> {
  const refused = tokenRefusal(actor);
  if (refused) return refused;
  if (!picks.length) return fail("nothing_selected", "name at least one proposal", 400);
  const db = getDb();
  const want = new Map(picks.map((p) => [p.id, p.revision]));

  let result: Result<{ outcomes: ApplyOutcome[]; report: ImpactReport | null }> | ImpactRefusal;
  try {
    result = await db.transaction(async (tx) => {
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

      const now = new Date();
      let outcomes: ApplyOutcome[];
      let report: ImpactReport | null = null;
      if (rows.every((r) => r.playClass === "N")) {
        outcomes = await applyRows(tx, actor, rows, now);
      } else {
        ({ outcomes, report } = await applyAndMeasure(tx, actor, rows, now));
        if (report.blocking.length) {
          throw new Rollback({ ...fail("impact_blocked", report.blocking.map((b) => b.message).join("; "), 409), report });
        }
        if (report.warnings.length && opts.impactKey !== report.key) {
          throw new Rollback({
            ...fail("impact_changed", "the impact report has warnings you haven't approved, or it changed; review it and approve again", 409),
            report,
          });
        }
      }
      await tx.update(schema.kbProposalBatches).set({ updatedAt: now }).where(eq(schema.kbProposalBatches.id, batchId));
      return { outcomes, report };
    });
  } catch (e) {
    if (e instanceof Rollback) return e.value as ImpactRefusal;
    throw e;
  }
  if (isOpError(result)) return result;

  let invalidatedRuns = 0;
  if (result.outcomes.some((o) => o.status === "applied")) {
    await reloadSnapshot();
    const themes = result.report?.themes.filter((t) => t.changed).map((t) => t.theme) ?? [];
    invalidatedRuns = await invalidateRunsForThemes(themes);
  }
  return { ...result, invalidatedRuns };
}

/**
 * The impact report for a batch's open proposals (or the named ones), as
 * approving them now would make it: applied in a transaction that is
 * always rolled back. Also says which would apply, go stale or fail.
 */
export async function previewImpact(
  actor: Actor,
  batchId: string,
  ids?: string[],
): Promise<Result<{ outcomes: ApplyOutcome[]; report: ImpactReport }>> {
  const db = getDb();
  try {
    await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(schema.kbProposals)
        .where(
          and(
            eq(schema.kbProposals.batchId, batchId),
            eq(schema.kbProposals.status, "open"),
            ids?.length ? inArray(schema.kbProposals.id, ids) : undefined,
          ),
        )
        .orderBy(asc(schema.kbProposals.seq));
      throw new Rollback(await applyAndMeasure(tx, actor, rows, new Date()));
    });
  } catch (e) {
    if (e instanceof Rollback) return e.value as { outcomes: ApplyOutcome[]; report: ImpactReport };
    throw e;
  }
  throw new Error("unreachable");
}

/**
 * Undo an applied proposal with its inverse (the values it replaced, or
 * the opposite op: archive for publish). A neutral one is filed in a batch
 * of its own and applied at once, as the admin's own action. A class L or
 * C one is only filed, so its own impact report is reviewed before it is
 * approved. Refuses when things changed since, so it never clobbers a later
 * edit, and for ops with no inverse (adding evidence, a source, a link, a
 * recipe or an item).
 */
export async function revertProposal(
  actor: Actor,
  id: string,
): Promise<Result<{ batchId: string; proposal: Proposal; applied: boolean }>> {
  const refused = tokenRefusal(actor);
  if (refused) return refused;
  const p = await loadProposal(id);
  if (!p) return fail("not_found", "proposal not found", 404);
  if (p.status !== "applied") return fail("not_applied", `the proposal is ${p.status}`, 409);
  const spec = KB_OPS.get(p.op);
  if (!spec?.inverse) return fail("no_inverse", `${p.op} can't be reverted; propose a correction instead`, 409);
  const db = getDb();
  const payload = p.payload as Values;
  const current = await spec.current(db, p.target, payload);
  const after = spec.applied ? spec.applied(payload) : payload;
  if (!current || !sameValues(current, after)) {
    return fail("changed_since", "it has changed since this was applied; revert by hand", 409);
  }
  const batch = await createBatch(actor, { title: `Revert: ${p.op} on ${p.target}`, summary: `Undoes proposal ${p.id}` });
  const filed = await fileProposal(actor, batch.id, {
    op: spec.inverseOp ?? p.op,
    target: p.target,
    payload: spec.inverse(payload, p.expected as Values),
    rationale: `Revert of ${p.id}`,
    sources: p.sources,
  });
  if (isOpError(filed)) return filed;
  await db.update(schema.kbProposals).set({ revertOf: p.id }).where(eq(schema.kbProposals.id, filed.id));
  if (filed.playClass !== "N") return { batchId: batch.id, proposal: { ...filed, revertOf: p.id }, applied: false };
  const applied = await approveProposals(actor, batch.id, [{ id: filed.id, revision: filed.revision }]);
  if (isOpError(applied)) return applied;
  const done = (await loadProposal(filed.id))!;
  return { batchId: batch.id, proposal: done, applied: true };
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
