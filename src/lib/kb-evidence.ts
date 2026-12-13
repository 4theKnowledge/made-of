/**
 * Reads and helpers for the evidence and source admin routes (T-0683,
 * playbook G1). Shapes match @made-of/contract/admin-kb.
 */

import { asc, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import type { z } from "zod";
import type { Evidence, Source } from "@made-of/contract/admin-kb";

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Exec = Db | Tx;
export type { Tx };

export type SourceRow = z.infer<typeof Source>;
export type EvidenceRow = z.infer<typeof Evidence>;

const sourceCols = {
  id: schema.sources.id,
  code: schema.sources.code,
  kind: schema.sources.kind,
  title: schema.sources.title,
  authors: schema.sources.authors,
  year: schema.sources.year,
  published: schema.sources.published,
  url: schema.sources.url,
};

/** Evidence entries (with their sources, in order) for the given evidence
 *  ids or for every entry on one link. */
export async function loadEvidence(
  db: Exec,
  where: { linkId: string } | { ids: string[] },
): Promise<EvidenceRow[]> {
  const rows = await db
    .select({
      id: schema.linkEvidence.id,
      linkId: schema.linkEvidence.linkId,
      type: schema.linkEvidence.type,
      stance: schema.linkEvidence.stance,
      summary: schema.linkEvidence.summary,
      position: schema.linkEvidence.position,
    })
    .from(schema.linkEvidence)
    .where(
      "linkId" in where
        ? eq(schema.linkEvidence.linkId, where.linkId)
        : inArray(schema.linkEvidence.id, where.ids.length ? where.ids : ["00000000-0000-0000-0000-000000000000"]),
    )
    .orderBy(asc(schema.linkEvidence.position), asc(schema.linkEvidence.id));
  if (rows.length === 0) return [];
  const links = await db
    .select({ evidenceId: schema.evidenceSources.evidenceId, ...sourceCols })
    .from(schema.evidenceSources)
    .innerJoin(schema.sources, eq(schema.sources.id, schema.evidenceSources.sourceId))
    .where(inArray(schema.evidenceSources.evidenceId, rows.map((r) => r.id)))
    .orderBy(asc(schema.evidenceSources.position));
  const byEvidence = new Map<string, SourceRow[]>();
  for (const { evidenceId, ...src } of links) {
    const list = byEvidence.get(evidenceId) ?? [];
    list.push(src);
    byEvidence.set(evidenceId, list);
  }
  return rows.map((r) => ({ ...r, sources: byEvidence.get(r.id) ?? [] }));
}

/** Source ids for codes, in the order given; `missing` lists unknown codes. */
export async function resolveSourceCodes(
  db: Exec,
  codes: string[],
): Promise<{ ids: string[]; missing: string[] }> {
  const unique = [...new Set(codes)];
  const rows = await db
    .select({ id: schema.sources.id, code: schema.sources.code })
    .from(schema.sources)
    .where(inArray(schema.sources.code, unique));
  const byCode = new Map(rows.map((r) => [r.code, r.id]));
  return {
    ids: unique.flatMap((c) => (byCode.has(c) ? [byCode.get(c)!] : [])),
    missing: unique.filter((c) => !byCode.has(c)),
  };
}

/** Replace an evidence entry's source list. */
export async function setEvidenceSources(tx: Exec, evidenceId: string, sourceIds: string[]): Promise<void> {
  await tx.delete(schema.evidenceSources).where(eq(schema.evidenceSources.evidenceId, evidenceId));
  if (sourceIds.length) {
    await tx
      .insert(schema.evidenceSources)
      .values(sourceIds.map((sourceId, position) => ({ evidenceId, sourceId, position })));
  }
}

/** Add an evidence entry at the end of a link's list, citing `sourceIds` in
 *  order. Shared by the evidence route and the `evidence.add` proposal
 *  (T-0689). Run it in a transaction. */
export async function insertEvidence(
  tx: Exec,
  linkId: string,
  input: { type: string; stance: "supports" | "contradicts"; summary: string },
  sourceIds: string[],
): Promise<string> {
  const [{ next }] = await tx
    .select({ next: sql<number>`coalesce(max(${schema.linkEvidence.position}) + 1, 0)::int` })
    .from(schema.linkEvidence)
    .where(eq(schema.linkEvidence.linkId, linkId));
  const [row] = await tx
    .insert(schema.linkEvidence)
    .values({ linkId, type: input.type, stance: input.stance, summary: input.summary, position: next })
    .returning({ id: schema.linkEvidence.id });
  await setEvidenceSources(tx, row.id, sourceIds);
  return row.id;
}

/** Edit an evidence entry's fields and, when `sourceIds` is given, replace
 *  its source list. False when it doesn't exist. Run it in a transaction. */
export async function updateEvidence(
  tx: Exec,
  id: string,
  fields: { type?: string; stance?: "supports" | "contradicts"; summary?: string },
  sourceIds: string[] | null,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: schema.linkEvidence.id })
    .from(schema.linkEvidence)
    .where(eq(schema.linkEvidence.id, id))
    .limit(1);
  if (!row) return false;
  if (Object.keys(fields).length) {
    await tx.update(schema.linkEvidence).set(fields).where(eq(schema.linkEvidence.id, id));
  }
  if (sourceIds) await setEvidenceSources(tx, id, sourceIds);
  return true;
}

/** A source's codes in an evidence entry, in order. */
export async function evidenceSourceCodes(db: Exec, evidenceId: string): Promise<string[]> {
  const rows = await db
    .select({ code: schema.sources.code })
    .from(schema.evidenceSources)
    .innerJoin(schema.sources, eq(schema.sources.id, schema.evidenceSources.sourceId))
    .where(eq(schema.evidenceSources.evidenceId, evidenceId))
    .orderBy(asc(schema.evidenceSources.position));
  return rows.map((r) => r.code);
}

/** Insert a source; null when its code exists (sources are never
 *  overwritten). */
export async function insertSource(
  db: Exec,
  s: {
    code: string;
    kind: SourceRow["kind"];
    title: string;
    authors?: string | null;
    year?: number | null;
    published?: string | null;
    url?: string | null;
  },
): Promise<string | null> {
  const [row] = await db
    .insert(schema.sources)
    .values({
      code: s.code,
      kind: s.kind,
      title: s.title,
      authors: s.authors ?? null,
      year: s.year ?? null,
      published: s.published ?? null,
      url: s.url ?? null,
    })
    .onConflictDoNothing({ target: schema.sources.code })
    .returning({ id: schema.sources.id });
  return row?.id ?? null;
}

/** Sources whose code, title, authors or url contains `q` (case ignored),
 *  with how many evidence entries cite each. */
export async function searchSources(q: string, limit: number): Promise<Array<SourceRow & { evidenceCount: number }>> {
  const db = getDb();
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const count = sql<number>`(select count(*)::int from ${schema.evidenceSources} es where es.source_id = ${schema.sources.id})`;
  const where = q
    ? sql`${schema.sources.code} ilike ${like} or ${schema.sources.title} ilike ${like} or coalesce(${schema.sources.authors}, '') ilike ${like} or coalesce(${schema.sources.url}, '') ilike ${like}`
    : undefined;
  return db
    .select({ ...sourceCols, evidenceCount: count })
    .from(schema.sources)
    .where(where)
    .orderBy(asc(schema.sources.code))
    .limit(limit);
}

export async function loadSource(db: Exec, id: string): Promise<SourceRow | null> {
  const [row] = await db.select(sourceCols).from(schema.sources).where(eq(schema.sources.id, id)).limit(1);
  return row ?? null;
}

/** A zod failure as the routes' 400 body. */
export function invalidBody(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): Response {
  return Response.json(
    {
      error: "invalid_body",
      issues: error.issues.map((i) => `${i.path.map(String).join(".") || "(body)"}: ${i.message}`),
    },
    { status: 400 },
  );
}

/** The request's JSON body, or null when it isn't JSON. */
export async function jsonBody(req: Request): Promise<unknown | null> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}
