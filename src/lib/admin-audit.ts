/**
 * The admin audit log (T-0603, runbook Phase 4b step 3): every admin write
 * records who, what and when, and how it ended.
 *
 * - The gate (requireAdminFor / adminSessionFor in ./admin-guard) inserts
 *   the row when it lets an admin write through (or refuses it for a stale
 *   step-up), so every write is logged even on a route nobody wrapped.
 * - `withAdminAudit(module)` wraps a route module's handlers and fills in the
 *   response status and the route's path param once the handler answers.
 *   apps/server's admin mount and every Next admin route file use it.
 *
 * Never the request body: it can hold personal data. A failed insert is
 * logged, not fatal: the write itself goes to the same database, so a
 * broken log can't hide a write that would otherwise have landed.
 */

import { desc, eq, lt } from "drizzle-orm";
import { getDb, schema } from "@/db/client";

/** The audit row the gate opened for a request, keyed on the request object. */
const pending = new WeakMap<object, number>();

/** Methods that change nothing: never logged, never stepped up. */
export const isAdminWrite = (method: string | undefined): boolean =>
  !!method && !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());

/** Insert the audit row for an admin write; remembers it for withAdminAudit. */
export async function recordAdminWrite(
  req: object,
  entry: { userId: string; method: string; path: string; status?: number | null; client?: string | null; tokenId?: string | null },
): Promise<void> {
  try {
    const [row] = await getDb()
      .insert(schema.adminAudit)
      .values({
        userId: entry.userId,
        method: entry.method.toUpperCase(),
        path: entry.path,
        status: entry.status ?? null,
        client: entry.client ?? null,
        tokenId: entry.tokenId ?? null,
      })
      .returning({ id: schema.adminAudit.id });
    if (row && entry.status == null) pending.set(req, row.id);
  } catch (err) {
    console.error("[admin-audit] could not record", entry.method, entry.path, err);
  }
}

async function settle(req: object, status: number, ctx: unknown): Promise<void> {
  const id = pending.get(req);
  if (id === undefined) return;
  pending.delete(req);
  let targetId: string | null = null;
  try {
    const params = await (ctx as { params?: Promise<Record<string, unknown>> } | undefined)?.params;
    const first = params ? Object.values(params).find((v) => typeof v === "string") : undefined;
    targetId = typeof first === "string" ? first : null;
  } catch {
    // no params
  }
  try {
    await getDb().update(schema.adminAudit).set({ status, targetId }).where(eq(schema.adminAudit.id, id));
  } catch (err) {
    console.error("[admin-audit] could not settle", id, err);
  }
}

type Handler = (req: Request, ctx: never) => Promise<Response>;

/**
 * The same module with each handler wrapped to record its outcome on the
 * audit row the gate opened. Reads are untouched (the gate opens no row).
 */
export function withAdminAudit<M extends object>(mod: M): M {
  const out: Record<string, unknown> = { ...(mod as Record<string, unknown>) };
  for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
    const handler = (mod as Record<string, unknown>)[method];
    if (typeof handler !== "function") continue;
    out[method] = async (req: Request, ctx: never) => {
      let res: Response;
      try {
        res = await (handler as Handler)(req, ctx);
      } catch (err) {
        await settle(req, 500, ctx);
        throw err;
      }
      await settle(req, res.status, ctx);
      return res;
    };
  }
  return out as M;
}

/** One audit row as the API and the web page show it. */
export interface AdminAuditRow {
  id: number;
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  method: string;
  path: string;
  targetId: string | null;
  status: number | null;
  client: string | null;
  proposalId: string | null;
  tokenLabel: string | null;
  createdAt: string;
}

/** A page of the log, newest first: rows with an id below `before`, if given. */
export async function listAdminAudit(opts: { before: number | null; limit: number }): Promise<{
  entries: AdminAuditRow[];
  nextBefore: number | null;
}> {
  const a = schema.adminAudit;
  const rows = await getDb()
    .select({
      id: a.id,
      userId: a.userId,
      userName: schema.authUser.name,
      userEmail: schema.authUser.email,
      method: a.method,
      path: a.path,
      targetId: a.targetId,
      status: a.status,
      client: a.client,
      proposalId: a.proposalId,
      tokenLabel: schema.adminTokens.label,
      createdAt: a.createdAt,
    })
    .from(a)
    .leftJoin(schema.authUser, eq(schema.authUser.id, a.userId))
    .leftJoin(schema.adminTokens, eq(schema.adminTokens.id, a.tokenId))
    .where(opts.before === null ? undefined : lt(a.id, opts.before))
    .orderBy(desc(a.id))
    .limit(opts.limit + 1);
  const page = rows.slice(0, opts.limit);
  return {
    entries: page.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    nextBefore: rows.length > opts.limit ? page[page.length - 1].id : null,
  };
}
