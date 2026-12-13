/**
 * The knowledge-base operations a proposal can carry (T-0689, KB playbook
 * 5.3 and G11). Phase 3 has the neutral (class N) ones: they change what
 * players read, never what they can do, so applying one ends no run.
 *
 * Each op has:
 * - `payload`: the zod schema of what an agent sends;
 * - `check`: normalises the payload and checks it against the database
 *   (target exists, sources exist, the pictogram sanitises, it changes
 *   something); returns the payload to store and the current values it
 *   replaces (`expected`);
 * - `current`: those current values again, at approval, to tell whether
 *   someone changed them since (the proposal is then `stale`);
 * - `apply`: the write, inside the approval's transaction;
 * - `inverse` (edits only): the payload that undoes it, for revert.
 *
 * The same normalisers and writers back the admin routes
 * (./fields, @/lib/kb-evidence), so a proposal writes what the web admin
 * would.
 */

import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@/db/client";
import type { KbPlayClass } from "@/db/schema";
import { EvidenceCreate, EvidencePatch, SourceCreate, SourcePatch } from "@made-of/contract/admin-kb";
import {
  evidenceSourceCodes,
  insertEvidence,
  insertSource,
  resolveSourceCodes,
  updateEvidence,
  type Exec,
  type Tx,
} from "@/lib/kb-evidence";
import { firstAppearedFields, normaliseName, pictogramValue, trimOrNull } from "./fields";

export type Values = Record<string, unknown>;

export interface OpError {
  error: string;
  message: string;
  status: number;
}

/** What earlier open proposals in the same batch will add, so a later one
 *  may rely on it (evidence citing a source added before it). */
export interface OpContext {
  pendingSources: Set<string>;
}

export const emptyContext = (): OpContext => ({ pendingSources: new Set() });

export type TargetKind = "item" | "link" | "recipe" | "evidence" | "kind" | "theme" | "source";

export interface OpSpec {
  op: string;
  playClass: KbPlayClass;
  target: TargetKind;
  /** One line for tool descriptions and the cockpit. */
  summary: string;
  payload: z.ZodType<Values>;
  check(db: Exec, target: string, payload: Values, ctx: OpContext): Promise<{ payload: Values; expected: Values } | OpError>;
  current(db: Exec, target: string, payload: Values): Promise<Values | null>;
  apply(tx: Tx, target: string, payload: Values): Promise<void>;
  inverse?(payload: Values, expected: Values): Values;
  /** Source codes the payload cites (for dependency checks). */
  cites?(payload: Values): string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isOpError = (v: unknown): v is OpError =>
  !!v && typeof v === "object" && "error" in v && "status" in v;

const err = (error: string, message: string, status = 400): OpError => ({ error, message, status });
const notFound = (what: string) => err("not_found", `${what} not found`, 404);

/** Order-insensitive for object keys, order-sensitive for arrays. */
export function sameValues(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b);
}
function stable(v: unknown): string {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
    .join(",")}}`;
}

/** The keys of `row` that `payload` sets. */
const pick = (row: Values, payload: Values): Values =>
  Object.fromEntries(Object.keys(payload).map((k) => [k, row[k] ?? null]));

const nonEmpty = (p: object) => Object.keys(p).length > 0;

/** An edit op over one row's plain fields: check = normalise + exists + changes something. */
function fieldEdit(opts: {
  op: string;
  target: TargetKind;
  summary: string;
  payload: z.ZodType<Values>;
  normalise?: (p: Values) => Values | OpError;
  load: (db: Exec, target: string) => Promise<Values | null>;
  what: string;
  extra?: (db: Exec, target: string, p: Values) => Promise<OpError | null>;
  write: (tx: Tx, target: string, p: Values) => Promise<void>;
}): OpSpec {
  const current = async (db: Exec, target: string, payload: Values) => {
    const row = await opts.load(db, target);
    return row ? pick(row, payload) : null;
  };
  return {
    op: opts.op,
    playClass: "N",
    target: opts.target,
    summary: opts.summary,
    payload: opts.payload,
    current,
    async check(db, target, raw) {
      const payload = opts.normalise ? opts.normalise(raw) : raw;
      if (isOpError(payload)) return payload;
      const expected = await current(db, target, payload);
      if (!expected) return notFound(opts.what);
      if (sameValues(expected, payload)) return err("no_change", "it already has these values", 409);
      const bad = opts.extra ? await opts.extra(db, target, payload) : null;
      return bad ?? { payload, expected };
    },
    apply: opts.write,
    inverse: (_payload, expected) => expected,
  };
}

const byUuid = <T>(target: string, run: () => Promise<T | null>): Promise<T | null> =>
  UUID.test(target) ? run() : Promise.resolve(null);

async function loadItem(db: Exec, id: string): Promise<Values | null> {
  return byUuid(id, async () => {
    const [row] = await db
      .select({
        name: schema.items.name,
        fact: schema.items.fact,
        firstAppeared: schema.items.firstAppeared,
        symbol: schema.items.symbol,
        tags: schema.items.tags,
        pictogram: schema.items.pictogram,
      })
      .from(schema.items)
      .where(eq(schema.items.id, id))
      .limit(1);
    return row ?? null;
  });
}

const Pictogram = z.object({ pictogram: z.string().max(20_000).nullable() }).strict();
function normalisePictogram(p: Values): Values | OpError {
  const r = pictogramValue(p.pictogram);
  return r.ok ? { pictogram: r.value } : err("bad_pictogram", r.errors.join(" "));
}

/** Codes cited that neither exist nor are added earlier in the batch. */
async function missingSources(db: Exec, codes: string[], ctx: OpContext): Promise<string[]> {
  const { missing } = await resolveSourceCodes(db, codes);
  return missing.filter((c) => !ctx.pendingSources.has(c));
}

async function sourceIds(tx: Exec, codes: string[]): Promise<string[]> {
  const { ids, missing } = await resolveSourceCodes(tx, codes);
  if (missing.length) throw new Error(`unknown sources at apply: ${missing.join(", ")}`);
  return ids;
}

const SourceFields = {
  id: schema.sources.id,
  kind: schema.sources.kind,
  title: schema.sources.title,
  authors: schema.sources.authors,
  year: schema.sources.year,
  published: schema.sources.published,
  url: schema.sources.url,
};

async function loadSourceByCode(db: Exec, code: string): Promise<Values | null> {
  const [row] = await db.select(SourceFields).from(schema.sources).where(eq(schema.sources.code, code)).limit(1);
  return row ?? null;
}

const OPS: OpSpec[] = [
  fieldEdit({
    op: "item.text",
    target: "item",
    what: "item",
    summary: "An item's fact, firstAppeared, symbol or tags",
    payload: z
      .object({
        fact: z.string().trim().min(1).max(2000),
        firstAppeared: z.string().max(100).nullable(),
        symbol: z.string().max(8).nullable(),
        tags: z.array(z.string().trim().min(1).max(40)).max(30),
      })
      .partial()
      .strict()
      .refine(nonEmpty, "nothing to change") as z.ZodType<Values>,
    normalise: (p) => {
      const out: Values = { ...p };
      if ("firstAppeared" in p) out.firstAppeared = trimOrNull(p.firstAppeared as string | null);
      if ("symbol" in p) out.symbol = trimOrNull(p.symbol as string | null);
      return out;
    },
    load: loadItem,
    write: async (tx, id, p) => {
      const patch: Partial<typeof schema.items.$inferInsert> = { updatedAt: new Date() };
      if ("fact" in p) patch.fact = p.fact as string;
      if ("firstAppeared" in p) Object.assign(patch, firstAppearedFields(p.firstAppeared as string | null));
      if ("symbol" in p) patch.symbol = p.symbol as string | null;
      if ("tags" in p) patch.tags = p.tags as string[];
      await tx.update(schema.items).set(patch).where(eq(schema.items.id, id));
    },
  }),
  fieldEdit({
    op: "item.rename",
    target: "item",
    what: "item",
    summary: "An item's display name (the slug never changes)",
    payload: z.object({ name: z.string().trim().min(1).max(80) }).strict() as z.ZodType<Values>,
    normalise: (p) => ({ name: normaliseName(p.name as string) }),
    load: loadItem,
    extra: async (db, id, p) => {
      const [taken] = await db
        .select({ id: schema.items.id })
        .from(schema.items)
        .where(and(eq(schema.items.name, p.name as string), ne(schema.items.id, id)))
        .limit(1);
      return taken ? err("name_taken", `another item is called "${p.name}"`, 409) : null;
    },
    write: async (tx, id, p) => {
      await tx.update(schema.items).set({ name: p.name as string, updatedAt: new Date() }).where(eq(schema.items.id, id));
    },
  }),
  fieldEdit({
    op: "item.pictogram",
    target: "item",
    what: "item",
    summary: "An item's pictogram (32×32 SVG inner markup; null clears it)",
    payload: Pictogram as z.ZodType<Values>,
    normalise: normalisePictogram,
    load: loadItem,
    write: async (tx, id, p) => {
      await tx
        .update(schema.items)
        .set({ pictogram: p.pictogram as string | null, updatedAt: new Date() })
        .where(eq(schema.items.id, id));
    },
  }),
  fieldEdit({
    op: "kind.pictogram",
    target: "kind",
    what: "kind",
    summary: "A kind's pictogram, the fallback for its items",
    payload: Pictogram as z.ZodType<Values>,
    normalise: normalisePictogram,
    load: async (db, code) => {
      const [row] = await db
        .select({ pictogram: schema.kinds.pictogram })
        .from(schema.kinds)
        .where(eq(schema.kinds.code, code))
        .limit(1);
      return row ?? null;
    },
    write: async (tx, code, p) => {
      await tx
        .update(schema.kinds)
        .set({ pictogram: p.pictogram as string | null, updatedAt: new Date() })
        .where(eq(schema.kinds.code, code));
    },
  }),
  fieldEdit({
    op: "theme.pictogram",
    target: "theme",
    what: "theme",
    summary: "A Combine theme's picker pictogram",
    payload: Pictogram as z.ZodType<Values>,
    normalise: normalisePictogram,
    load: async (db, code) => {
      const [row] = await db
        .select({ pictogram: schema.combineThemes.pictogram })
        .from(schema.combineThemes)
        .where(eq(schema.combineThemes.code, code))
        .limit(1);
      return row ?? null;
    },
    write: async (tx, code, p) => {
      await tx
        .update(schema.combineThemes)
        .set({ pictogram: p.pictogram as string | null, updatedAt: new Date() })
        .where(eq(schema.combineThemes.code, code));
    },
  }),
  fieldEdit({
    op: "link.note",
    target: "link",
    what: "link",
    summary: "A link's note (null clears it)",
    payload: z.object({ note: z.string().max(1000).nullable() }).strict() as z.ZodType<Values>,
    normalise: (p) => ({ note: trimOrNull(p.note as string | null) }),
    load: (db, id) =>
      byUuid(id, async () => {
        const [row] = await db.select({ note: schema.links.note }).from(schema.links).where(eq(schema.links.id, id)).limit(1);
        return row ?? null;
      }),
    write: async (tx, id, p) => {
      await tx.update(schema.links).set({ note: p.note as string | null }).where(eq(schema.links.id, id));
    },
  }),
  fieldEdit({
    op: "recipe.label",
    target: "recipe",
    what: "recipe",
    summary: "A recipe's label (null clears it)",
    payload: z.object({ label: z.string().max(80).nullable() }).strict() as z.ZodType<Values>,
    normalise: (p) => ({ label: trimOrNull(p.label as string | null) }),
    load: (db, id) =>
      byUuid(id, async () => {
        const [row] = await db
          .select({ label: schema.recipes.label })
          .from(schema.recipes)
          .where(eq(schema.recipes.id, id))
          .limit(1);
        return row ?? null;
      }),
    write: async (tx, id, p) => {
      await tx.update(schema.recipes).set({ label: p.label as string | null }).where(eq(schema.recipes.id, id));
    },
  }),
  {
    op: "evidence.add",
    playClass: "N",
    target: "link",
    summary: "A new evidence entry on a link, citing sources by code",
    payload: EvidenceCreate as unknown as z.ZodType<Values>,
    cites: (p) => p.sources as string[],
    async current(db, linkId) {
      return byUuid(linkId, async () => {
        const [row] = await db
          .select({ isCanary: schema.links.isCanary })
          .from(schema.links)
          .where(eq(schema.links.id, linkId))
          .limit(1);
        return row ? { isCanary: row.isCanary } : null;
      });
    },
    async check(db, linkId, payload, ctx) {
      const expected = await this.current(db, linkId, payload);
      if (!expected) return notFound("link");
      if (expected.isCanary) return err("canary_link", "a canary link takes no evidence", 409);
      const missing = await missingSources(db, payload.sources as string[], ctx);
      if (missing.length) return err("unknown_source", `unknown sources: ${missing.join(", ")}`);
      return { payload, expected };
    },
    async apply(tx, linkId, p) {
      const ids = await sourceIds(tx, p.sources as string[]);
      await insertEvidence(
        tx,
        linkId,
        { type: p.type as string, stance: p.stance as "supports" | "contradicts", summary: p.summary as string },
        ids,
      );
    },
  },
  {
    op: "evidence.edit",
    playClass: "N",
    target: "evidence",
    summary: "An evidence entry's type, stance, summary or sources (the list is replaced)",
    payload: EvidencePatch as unknown as z.ZodType<Values>,
    cites: (p) => (p.sources as string[] | undefined) ?? [],
    async current(db, id, payload) {
      return byUuid(id, async () => {
        const [row] = await db
          .select({ type: schema.linkEvidence.type, stance: schema.linkEvidence.stance, summary: schema.linkEvidence.summary })
          .from(schema.linkEvidence)
          .where(eq(schema.linkEvidence.id, id))
          .limit(1);
        if (!row) return null;
        const full: Values = { ...row };
        if ("sources" in payload) full.sources = await evidenceSourceCodes(db, id);
        return pick(full, payload);
      });
    },
    async check(db, id, payload, ctx) {
      const expected = await this.current(db, id, payload);
      if (!expected) return notFound("evidence entry");
      if (sameValues(expected, payload)) return err("no_change", "it already has these values", 409);
      if (payload.sources) {
        const missing = await missingSources(db, payload.sources as string[], ctx);
        if (missing.length) return err("unknown_source", `unknown sources: ${missing.join(", ")}`);
      }
      return { payload, expected };
    },
    async apply(tx, id, p) {
      const { sources, ...fields } = p as Values & { sources?: string[] };
      const ids = sources ? await sourceIds(tx, sources) : null;
      await updateEvidence(tx, id, fields as Parameters<typeof updateEvidence>[2], ids);
    },
    inverse: (_payload, expected) => expected,
  },
  {
    op: "source.add",
    playClass: "N",
    target: "source",
    summary: "A new source; its code is the target",
    payload: SourceCreate as unknown as z.ZodType<Values>,
    async current(db, code) {
      return { exists: !!(await loadSourceByCode(db, code)) };
    },
    async check(db, code, payload, ctx) {
      if (payload.code !== code) return err("code_mismatch", "the target must be the source's code");
      if (ctx.pendingSources.has(code)) return err("already_proposed", `${code} is already added earlier in this batch`, 409);
      const expected = await this.current(db, code, payload);
      if (expected?.exists) return err("already_exists", `${code} exists; cite it, or propose source.edit`, 409);
      return { payload, expected: expected! };
    },
    async apply(tx, _code, p) {
      const id = await insertSource(tx, p as Parameters<typeof insertSource>[1]);
      if (!id) throw new Error(`source ${String(p.code)} exists at apply`);
    },
  },
  fieldEdit({
    op: "source.edit",
    target: "source",
    what: "source",
    summary: "A source's details, such as a broken url (the code never changes)",
    payload: SourcePatch as unknown as z.ZodType<Values>,
    load: loadSourceByCode,
    write: async (tx, code, p) => {
      await tx.update(schema.sources).set(p).where(eq(schema.sources.code, code));
    },
  }),
];

export const KB_OPS: ReadonlyMap<string, OpSpec> = new Map(OPS.map((o) => [o.op, o]));
export const KB_OP_NAMES = OPS.map((o) => o.op);
