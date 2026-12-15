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

import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@/db/client";
import { EvidenceCreate, EvidencePatch, SourceCreate, SourcePatch } from "@made-of/contract/admin-kb";
import {
  evidenceSourceCodes,
  insertEvidence,
  insertSource,
  resolveSourceCodes,
  updateEvidence,
  type Exec,
} from "@/lib/kb-evidence";
import { firstAppearedFields, normaliseName, pictogramValue, trimOrNull } from "./fields";
import { currentFactKeys } from "@/lib/fact-stamp";
import { PLAY_OPS } from "./play-ops";
import {
  byUuid,
  err,
  fieldEdit,
  itemRef,
  linkKey,
  nonEmpty,
  notFound,
  pick,
  sameValues,
  type OpContext,
  topKindError,
  type OpError,
  type OpSpec,
  type Values,
} from "./spec";

export * from "./spec";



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

/** The links named by their ends (U12): recipe parts of `item`'s recipes
 *  (only the recipe labelled `recipe`, when given), or its item-level
 *  link of that type to `part`. */
async function linksByEnds(db: Exec, item: string, type: string, part: string, recipe: string | null) {
  if (type === "s" || (type === "n" && recipe === null)) {
    const rows = await db
      .select({ id: schema.links.id, isCanary: schema.links.isCanary })
      .from(schema.links)
      .where(and(eq(schema.links.itemId, item), eq(schema.links.type, type as "s"), eq(schema.links.targetItemId, part)));
    if (rows.length || type === "s") return rows;
  }
  const recipes = await db
    .select({ id: schema.recipes.id })
    .from(schema.recipes)
    .where(and(eq(schema.recipes.itemId, item), recipe === null ? undefined : recipe === "" ? isNull(schema.recipes.label) : eq(schema.recipes.label, recipe)));
  if (!recipes.length) return [];
  return db
    .select({ id: schema.links.id, isCanary: schema.links.isCanary })
    .from(schema.links)
    .where(
      and(
        inArray(schema.links.recipeId, recipes.map((r) => r.id)),
        eq(schema.links.type, type as "f"),
        eq(schema.links.targetItemId, part),
      ),
    );
}

const PartEvidence = EvidenceCreate.extend({
  linkType: z.enum(["f", "w", "n", "e", "s"]),
  part: z.string().trim().min(1).max(120),
  recipe: z.string().max(80).nullable().optional(),
}).strict();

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
    canonical: itemRef,
    write: async (tx, id, p) => {
      const patch: Partial<typeof schema.items.$inferInsert> = { updatedAt: new Date() };
      if ("fact" in p) patch.fact = p.fact as string;
      if ("firstAppeared" in p) Object.assign(patch, firstAppearedFields(p.firstAppeared as string | null));
      if ("symbol" in p) patch.symbol = p.symbol as string | null;
      if ("tags" in p) patch.tags = p.tags as string[];
      await tx.update(schema.items).set(patch).where(eq(schema.items.id, id));
    },
  }),
  {
    // Confirm a fact still reads true against the item's current recipes,
    // without changing it: approval stamps it (T-0791). For facts that
    // already fit the style, and for a fact_stale fact that is still true.
    op: "item.fact_confirm",
    playClass: "N",
    target: "item",
    summary: "Confirm an item's fact still matches its recipes, without changing it (stamps it)",
    payload: z.object({ fact: z.string().trim().min(1).max(2000) }).strict() as z.ZodType<Values>,
    async check(db, rawTarget, p) {
      const target = itemRef(rawTarget);
      const [row] = await byUuid(target, () =>
        db
          .select({ fact: schema.items.fact, key: schema.items.factRecipeKey })
          .from(schema.items)
          .where(eq(schema.items.id, target))
          .limit(1),
      ) ?? [];
      if (!row) return notFound("item");
      if (!row.fact?.trim()) return err("no_fact", "the item has no fact to confirm");
      if (row.fact.trim() !== (p.fact as string)) {
        return err("fact_differs", "that is not the item's current fact: change it with item.text", 409);
      }
      const now = (await currentFactKeys(db, [target])).get(target);
      if (row.key && row.key === now) return err("no_change", "the fact is already stamped against its current recipes", 409);
      return { payload: { fact: row.fact }, expected: { fact: row.fact }, target };
    },
    async current(db, target) {
      const row = await loadItem(db, target);
      return row ? { fact: row.fact ?? null } : null;
    },
    // The stamp is written once the whole batch has applied (engine), so a
    // recipe changed earlier in the same batch is the one it is stamped with.
    async apply() {},
    applied: (p) => ({ fact: p.fact }),
  },
  fieldEdit({
    op: "item.rename",
    target: "item",
    what: "item",
    summary: "An item's display name (the slug never changes)",
    payload: z.object({ name: z.string().trim().min(1).max(80) }).strict() as z.ZodType<Values>,
    normalise: (p) => ({ name: normaliseName(p.name as string) }),
    load: loadItem,
    canonical: itemRef,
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
    canonical: itemRef,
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
    op: "kind.text",
    target: "kind",
    what: "kind",
    summary: "A kind's or sub-kind's label or description (what is in it and what is not)",
    payload: z
      .object({
        label: z.string().trim().min(1).max(40),
        description: z.string().max(500).nullable(),
      })
      .partial()
      .strict()
      .refine(nonEmpty, "nothing to change") as unknown as z.ZodType<Values>,
    normalise: (p) => ("description" in p ? { ...p, description: trimOrNull(p.description as string | null) } : p),
    load: async (db, code) => {
      const [row] = await db
        .select({ label: schema.kinds.label, description: schema.kinds.description })
        .from(schema.kinds)
        .where(eq(schema.kinds.code, code))
        .limit(1);
      return row ?? null;
    },
    write: async (tx, code, p) => {
      const patch: Partial<typeof schema.kinds.$inferInsert> = { updatedAt: new Date() };
      if ("label" in p) patch.label = p.label as string;
      if ("description" in p) patch.description = p.description as string | null;
      await tx.update(schema.kinds).set(patch).where(eq(schema.kinds.code, code));
    },
  }),
  {
    // A sub-kind under a top-level kind, one level deep (T-0802). Neutral:
    // nothing uses it until items get it, and the Combine engine reads
    // items.kind only. A new top-level kind is a game decision, made in
    // /admin/kinds, never proposed.
    op: "kind.add",
    playClass: "N",
    target: "kind",
    summary: "A new sub-kind under a top-level kind; the target is its code",
    payload: z
      .object({
        parent: z.string().trim().min(1).max(40),
        label: z.string().trim().min(1).max(40),
        description: z.string().trim().min(1).max(500),
      })
      .strict() as unknown as z.ZodType<Values>,
    async current(db, code) {
      const [row] = await db.select({ code: schema.kinds.code }).from(schema.kinds).where(eq(schema.kinds.code, code)).limit(1);
      return { exists: !!row };
    },
    async check(db, raw, p, ctx) {
      const code = raw.trim().toLowerCase();
      if (!/^[a-z][a-z0-9-]*$/.test(code) || code.length > 40) return err("bad_code", "a kind code is lowercase a-z, 0-9 and -, starting with a letter");
      if (ctx.pendingKinds.has(code)) return err("already_proposed", `${code} is added earlier in this batch`, 409);
      const [row] = await db.select({ code: schema.kinds.code }).from(schema.kinds).where(eq(schema.kinds.code, code)).limit(1);
      if (row) return err("already_exists", `a kind ${code} exists`, 409);
      const bad = await topKindError(db, p.parent as string);
      if (bad) return bad.error === "subkind_as_kind" ? err("nested_subkind", "sub-kinds are one level deep: the parent must be a top-level kind") : bad;
      return { payload: { parent: p.parent, label: p.label, description: p.description }, expected: { exists: false }, target: code };
    },
    async apply(tx, code, p) {
      const [last] = await tx
        .select({ position: schema.kinds.position })
        .from(schema.kinds)
        .orderBy(desc(schema.kinds.position))
        .limit(1);
      await tx.insert(schema.kinds).values({
        code,
        parent: p.parent as string,
        label: p.label as string,
        description: p.description as string,
        position: (last?.position ?? 0) + 1,
      });
    },
  },
  {
    // An item's sub-kind (T-0802): a child of its kind, or null. Neutral
    // while the engine reads items.kind only; when missions use sub-kinds
    // this becomes play-affecting (content rules 2.2).
    op: "item.subkind",
    playClass: "N",
    target: "item",
    summary: "An item's sub-kind: a sub-kind of its kind (kb_kinds_list), or null to clear it",
    payload: z.object({ subkind: z.string().trim().min(1).max(40).nullable() }).strict() as unknown as z.ZodType<Values>,
    async current(db, id) {
      return byUuid(id, async () => {
        const [row] = await db.select({ subkind: schema.items.subkind }).from(schema.items).where(eq(schema.items.id, id)).limit(1);
        return row ? { subkind: row.subkind } : null;
      });
    },
    async check(db, raw, p, ctx) {
      const id = itemRef(raw);
      const item = await byUuid(id, async () => {
        const [row] = await db
          .select({ kind: schema.items.kind, subkind: schema.items.subkind, isCanary: schema.items.isCanary })
          .from(schema.items)
          .where(eq(schema.items.id, id))
          .limit(1);
        return row ?? null;
      });
      if (!item) return notFound("item");
      if (item.isCanary) return err("canary_item", "canary items stay with the owner", 409);
      const subkind = (p.subkind as string | null)?.toLowerCase() ?? null;
      if (subkind) {
        const [row] = await db.select({ parent: schema.kinds.parent }).from(schema.kinds).where(eq(schema.kinds.code, subkind)).limit(1);
        const parent = row ? row.parent : ctx.pendingKinds.get(subkind);
        if (parent === undefined) return err("unknown_kind", `no kind ${subkind}`, 404);
        if (parent === null) return err("not_a_subkind", `${subkind} is a top-level kind, not a sub-kind`);
        if (parent !== item.kind) return err("subkind_mismatch", `${subkind} is a sub-kind of ${parent}, and this item is ${item.kind}`);
      }
      if (subkind === item.subkind) return err("no_change", "it already has these values", 409);
      return { payload: { subkind }, expected: { subkind: item.subkind }, target: id };
    },
    async apply(tx, id, p) {
      await tx.update(schema.items).set({ subkind: p.subkind as string | null, updatedAt: new Date() }).where(eq(schema.items.id, id));
    },
    inverse: (_p, expected) => expected,
    touches: (id) => [id],
  },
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
    // Evidence on a link named by its ends rather than its id, so it can
    // follow the recipe.add, recipe.parts or link.add that creates the link
    // in the same batch (U12, T-0774). The target is the item the link
    // belongs to: a recipe's output, or an item-level link's `from`.
    op: "evidence.part",
    playClass: "N",
    target: "item",
    summary: "A new evidence entry on a link named by its ends (item, linkType, part; recipe label when the item has several), which may be added earlier in the batch",
    payload: PartEvidence as unknown as z.ZodType<Values>,
    cites: (p) => p.sources as string[],
    async current(db, item, p) {
      const found = await linksByEnds(db, item, p.linkType as string, p.part as string, (p.recipe as string | null | undefined) ?? null);
      if (found.length !== 1) return null;
      return { isCanary: found[0].isCanary };
    },
    async check(db, raw, p, ctx) {
      const item = itemRef(raw);
      const payload: Values = { ...p, part: itemRef(p.part as string), recipe: p.recipe === undefined ? null : p.recipe };
      const recipe = payload.recipe as string | null;
      const found = await linksByEnds(db, item, payload.linkType as string, payload.part as string, recipe);
      const pending = ctx.pendingLinks.has(linkKey(item, payload.linkType as string, payload.part as string));
      if (found.length > 1 && !pending) return err("ambiguous_link", "the item has that part in several recipes; give the recipe's label (\"\" for an unlabelled one)", 409);
      if (!found.length && !pending) return err("not_found", "no such link, and no earlier proposal in the batch (or a batch it depends on) adds it", 404);
      if (found.length && pending) return err("ambiguous_link", "the link exists and the batch adds another like it; name the recipe by its label", 409);
      if (found[0]?.isCanary) return err("canary_link", "a canary link takes no evidence", 409);
      const missing = await missingSources(db, payload.sources as string[], ctx);
      if (missing.length) return err("unknown_source", `unknown sources: ${missing.join(", ")}`);
      return { payload, expected: { isCanary: false }, target: item };
    },
    async apply(tx, item, p) {
      const found = await linksByEnds(tx, item, p.linkType as string, p.part as string, (p.recipe as string | null) ?? null);
      if (found.length !== 1) throw new Error("evidence.part: the link is not unique at apply");
      const ids = await sourceIds(tx, p.sources as string[]);
      await insertEvidence(
        tx,
        found[0].id,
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

const ALL = [...OPS, ...PLAY_OPS];
export const KB_OPS: ReadonlyMap<string, OpSpec> = new Map(ALL.map((o) => [o.op, o]));
export const KB_OP_NAMES = ALL.map((o) => o.op);
