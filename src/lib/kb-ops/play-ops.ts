/**
 * The play-affecting knowledge-base operations (T-0695, KB playbook 3 and
 * 5.3). Class L ops can change the Daily link (its moves or par) and end no
 * Combine run; class C ops change recipes, items or theme membership, and
 * applying them ends runs in the themes whose playable bundle changed. The
 * impact report (@/lib/kb-proposals/impact) measures both before approval.
 *
 * Items may be named by id or by slug, and an item an earlier `item.add` in
 * the batch creates may be used before it exists (its id is its slug's
 * UUIDv5). There are no delete ops, and none touches a canary: canaries
 * stay with the owner.
 */

import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@/db/client";
import type { Confidence, ItemKind, LinkType, Tier } from "@/db/schema";
import { slug as slugOf } from "@/data/load";
import { itemIdForSlug } from "@/data/rows";
import type { Exec, Tx } from "@/lib/kb-evidence";
import { firstAppearedFields, normaliseName, trimOrNull } from "./fields";
import {
  byUuid,
  err,
  fieldEdit,
  itemRef,
  itemTaken,
  linkKey,
  missingItems,
  nonEmpty,
  notFound,
  resolveItems,
  sameValues,
  type OpContext,
  topKindError,
  type OpError,
  type OpSpec,
  type Values,
} from "./spec";
import { planMembership, writeMembership } from "./theme-members";

const Ref = z.string().trim().min(1).max(120);
const ConfidenceZ = z.enum(["established", "strong", "debated", "hypothesis"]);
const PartZ = z
  .object({
    type: z.enum(["f", "w", "n", "e"]),
    item: Ref,
    confidence: ConfidenceZ.optional(),
    note: z.string().max(1000).nullable().optional(),
  })
  .strict();
type Part = { type: string; item: string; confidence: Confidence; note: string | null };

const normaliseParts = (parts: unknown[] | undefined): Part[] =>
  ((parts ?? []) as Array<z.infer<typeof PartZ>>).map((p) => ({
    type: p.type,
    item: itemRef(p.item),
    confidence: p.confidence ?? "established",
    note: trimOrNull(p.note ?? null),
  }));

const partSig = (p: { type: string; item: string }) => `${p.type}:${p.item}`;
const recipeSig = (parts: Array<{ type: string; item: string }>) => parts.map(partSig).sort().join("+");

/** Refuse canary items and unknown ones among `ids`. */
async function checkItems(db: Exec, ids: string[], ctx: OpContext): Promise<OpError | null> {
  const missing = await missingItems(db, ids, ctx);
  if (missing.length) return err("unknown_item", `no such item: ${missing.join(", ")}`, 404);
  const found = await resolveItems(db, ids, ctx);
  const canary = [...found.values()].filter((r) => r !== "pending" && r.isCanary);
  if (canary.length) return err("canary_item", "canary items stay with the owner", 409);
  return null;
}

async function linkRow(db: Exec, id: string) {
  return byUuid(id, async () => {
    const [row] = await db.select().from(schema.links).where(eq(schema.links.id, id)).limit(1);
    return row ?? null;
  });
}

async function itemStatus(db: Exec, id: string): Promise<string | null> {
  const [row] = await db.select({ status: schema.items.status }).from(schema.items).where(eq(schema.items.id, id)).limit(1);
  return row?.status ?? null;
}

/** An item's recipes as sorted part signatures, one string per recipe. */
async function recipeSigs(db: Exec, itemId: string): Promise<string[]> {
  const recipes = await db.select({ id: schema.recipes.id }).from(schema.recipes).where(eq(schema.recipes.itemId, itemId));
  if (!recipes.length) return [];
  const links = await db
    .select({ recipeId: schema.links.recipeId, type: schema.links.type, item: schema.links.targetItemId })
    .from(schema.links)
    .where(inArray(schema.links.recipeId, recipes.map((r) => r.id)));
  return recipes
    .map((r) =>
      links
        .filter((l) => l.recipeId === r.id)
        .map((l) => partSig(l))
        .sort()
        .join("+"),
    )
    .sort();
}

async function recipeParts(db: Exec, recipeId: string) {
  return db
    .select({ id: schema.links.id, type: schema.links.type, item: schema.links.targetItemId, isCanary: schema.links.isCanary })
    .from(schema.links)
    .where(eq(schema.links.recipeId, recipeId));
}

async function insertParts(tx: Tx, recipeId: string, parts: Part[]) {
  if (!parts.length) return;
  await tx.insert(schema.links).values(
    parts.map((p) => ({
      type: p.type as LinkType,
      recipeId,
      itemId: null,
      targetItemId: p.item,
      confidence: p.confidence,
      note: p.note,
      isCanary: false,
    })),
  );
}

const statusOp = (op: "item.publish" | "item.archive"): OpSpec => {
  const publish = op === "item.publish";
  return {
    op,
    playClass: "C",
    target: "item",
    summary: publish
      ? "Publish a draft item (status live): it enters the graph, Combine and the Daily link"
      : "Archive a live item (status draft): it leaves the graph; its rows stay",
    payload: z.object({}).strict() as unknown as z.ZodType<Values>,
    async current(db, id) {
      const status = await itemStatus(db, id);
      return status ? { status } : null;
    },
    async check(db, raw, _payload, ctx) {
      const id = itemRef(raw);
      const status = await itemStatus(db, id);
      if (!status) {
        // An item created earlier in the batch is a draft by then.
        if (publish && ctx.pendingItems.has(id)) return { payload: {}, expected: { status: "draft" }, target: id };
        return notFound("item");
      }
      const found = await resolveItems(db, [id], ctx);
      const row = found.get(id);
      if (row && row !== "pending" && row.isCanary) return err("canary_item", "canary items stay with the owner", 409);
      if (publish && status === "live") return err("no_change", "it is already live", 409);
      if (!publish && status !== "live") return err("no_change", `it is ${status}, not live`, 409);
      return { payload: {}, expected: { status }, target: id };
    },
    async apply(tx, id) {
      await tx
        .update(schema.items)
        .set({ status: publish ? "live" : "draft", updatedAt: new Date() })
        .where(eq(schema.items.id, id));
    },
    inverseOp: publish ? "item.archive" : "item.publish",
    applied: () => ({ status: publish ? "live" : "draft" }),
    inverse: () => ({}),
    touches: (id) => [id],
  };
};

export const PLAY_OPS: OpSpec[] = [
  /* ------------------------------------------------------------ class L */
  {
    op: "link.add",
    playClass: "L",
    target: "item",
    summary: "An item-level link (n depends on, s comes from) from the target item to another",
    payload: z
      .object({
        type: z.enum(["n", "s"]),
        to: Ref,
        confidence: ConfidenceZ.optional(),
        note: z.string().max(1000).nullable().optional(),
      })
      .strict() as unknown as z.ZodType<Values>,
    needsSources: true,
    async current(db, from, p) {
      const [row] = await db
        .select({ id: schema.links.id })
        .from(schema.links)
        .where(
          and(
            eq(schema.links.itemId, from),
            eq(schema.links.type, p.type as LinkType),
            eq(schema.links.targetItemId, p.to as string),
          ),
        )
        .limit(1);
      return { exists: !!row };
    },
    async check(db, raw, p, ctx) {
      const from = itemRef(raw);
      const payload: Values = {
        type: p.type,
        to: itemRef(p.to as string),
        confidence: (p.confidence as string | undefined) ?? "established",
        note: trimOrNull((p.note as string | null | undefined) ?? null),
      };
      if (from === payload.to) return err("self_link", "an item can't link to itself");
      const bad = await checkItems(db, [from, payload.to as string], ctx);
      if (bad) return bad;
      const expected = await this.current(db, from, payload);
      if (expected?.exists) return err("already_exists", "that link exists", 409);
      return { payload, expected: expected!, target: from };
    },
    async apply(tx, from, p) {
      await tx.insert(schema.links).values({
        type: p.type as LinkType,
        recipeId: null,
        itemId: from,
        targetItemId: p.to as string,
        confidence: p.confidence as Confidence,
        note: p.note as string | null,
        isCanary: false,
      });
    },
    touches: (from, p) => [from, p.to as string],
    addsLinks: async (_db, from, p) => [linkKey(from, p.type as string, p.to as string)],
  },
  {
    op: "link.remove",
    playClass: "L",
    target: "link",
    summary: "Remove an item-level link (its evidence goes with it); recipe parts change through recipe.parts",
    payload: z.object({}).strict() as unknown as z.ZodType<Values>,
    async current(db, id) {
      const l = await linkRow(db, id);
      return l ? { type: l.type, from: l.itemId, to: l.targetItemId, confidence: l.confidence } : null;
    },
    async check(db, id) {
      const l = await linkRow(db, id);
      if (!l) return notFound("link");
      if (l.recipeId) return err("recipe_link", "a recipe part; propose recipe.parts instead", 409);
      if (l.isCanary) return err("canary_link", "canary links stay with the owner", 409);
      return { payload: {}, expected: (await this.current(db, id, {}))! };
    },
    async apply(tx, id) {
      await tx.delete(schema.links).where(eq(schema.links.id, id));
    },
    touches: () => [],
  },
  {
    ...fieldEdit({
      op: "link.confidence",
      playClass: "L",
      target: "link",
      what: "link",
      summary: "A link's confidence; the Daily link walks only established and strong links",
      payload: z.object({ confidence: ConfidenceZ }).strict() as unknown as z.ZodType<Values>,
      load: async (db, id) => {
        const l = await linkRow(db, id);
        return l ? { confidence: l.confidence } : null;
      },
      extra: async (db, id) => {
        const l = await linkRow(db, id);
        return l?.isCanary ? err("canary_link", "canary links stay with the owner", 409) : null;
      },
      write: async (tx, id, p) => {
        await tx.update(schema.links).set({ confidence: p.confidence as Confidence }).where(eq(schema.links.id, id));
      },
    }),
    needsSources: true,
  },

  /* ------------------------------------------------------------ class C */
  {
    op: "item.add",
    playClass: "C",
    target: "item",
    summary: "A new item, always a draft; the target is its slug, and its id is the slug's UUIDv5",
    payload: z
      .object({
        name: z.string().trim().min(1).max(80),
        tier: z.enum(["F", "N", "M", "C", "P", "S"]),
        kind: z.string().trim().min(1).max(40),
        fact: z.string().trim().min(1).max(2000),
        firstAppeared: z.string().max(100).nullable().optional(),
        symbol: z.string().max(8).nullable().optional(),
        tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
      })
      .strict() as unknown as z.ZodType<Values>,
    async current(db, slug) {
      const [row] = await db
        .select({ id: schema.items.id })
        .from(schema.items)
        .where(eq(schema.items.id, itemIdForSlug(slug)))
        .limit(1);
      return { exists: !!row };
    },
    async check(db, raw, p, ctx) {
      const name = normaliseName(p.name as string);
      const slug = slugOf(name);
      if (!slug) return err("bad_slug", "the name makes no slug");
      if (raw.trim().toLowerCase() !== slug) return err("slug_mismatch", `the target must be the name's slug: ${slug}`);
      if (ctx.pendingItems.has(itemIdForSlug(slug))) return err("already_proposed", `${slug} is added earlier in this batch`, 409);
      if (await itemTaken(db, slug, name)) return err("already_exists", `an item ${slug} exists`, 409);
      const badKind = await topKindError(db, p.kind as string);
      if (badKind) return badKind;
      const payload: Values = {
        name,
        tier: p.tier,
        kind: p.kind,
        fact: p.fact,
        firstAppeared: trimOrNull((p.firstAppeared as string | null | undefined) ?? null),
        symbol: trimOrNull((p.symbol as string | null | undefined) ?? null),
        tags: (p.tags as string[] | undefined) ?? [],
      };
      return { payload, expected: { exists: false }, target: slug };
    },
    async apply(tx, slug, p) {
      await tx.insert(schema.items).values({
        id: itemIdForSlug(slug),
        slug,
        name: p.name as string,
        tier: p.tier as Tier,
        kind: p.kind as ItemKind,
        ...firstAppearedFields(p.firstAppeared as string | null),
        symbol: p.symbol as string | null,
        fact: p.fact as string,
        status: "draft",
        isCanary: false,
        tags: p.tags as string[],
      });
    },
    creates: (slug) => [itemIdForSlug(slug)],
    touches: () => [],
  },
  statusOp("item.publish"),
  statusOp("item.archive"),
  {
    ...fieldEdit({
      op: "item.structure",
      playClass: "C",
      target: "item",
      what: "item",
      summary: "An item's tier, kind or isCombineExcluded",
      payload: z
        .object({
          tier: z.enum(["F", "N", "M", "C", "P", "S"]),
          kind: z.string().trim().min(1).max(40),
          isCombineExcluded: z.boolean(),
        })
        .partial()
        .strict()
        .refine(nonEmpty, "nothing to change") as unknown as z.ZodType<Values>,
      canonical: itemRef,
      load: (db, id) =>
        byUuid(id, async () => {
          const [row] = await db
            .select({
              tier: schema.items.tier,
              kind: schema.items.kind,
              isCombineExcluded: schema.items.isCombineExcluded,
              isCanary: schema.items.isCanary,
            })
            .from(schema.items)
            .where(eq(schema.items.id, id))
            .limit(1);
          return row ?? null;
        }),
      extra: async (db, id, p) => {
        const [row] = await db.select({ isCanary: schema.items.isCanary }).from(schema.items).where(eq(schema.items.id, id)).limit(1);
        if (row?.isCanary) return err("canary_item", "canary items stay with the owner", 409);
        if (!("kind" in p)) return null;
        return topKindError(db, p.kind as string);
      },
      write: async (tx, id, p) => {
        const patch: Partial<typeof schema.items.$inferInsert> = { updatedAt: new Date() };
        if ("tier" in p) patch.tier = p.tier as Tier;
        if ("kind" in p) {
          patch.kind = p.kind as ItemKind;
          // A sub-kind belongs to one kind: a kind change drops one that no
          // longer fits (T-0802). Re-set it with item.subkind.
          const [cur] = await tx
            .select({ parent: schema.kinds.parent })
            .from(schema.items)
            .innerJoin(schema.kinds, eq(schema.kinds.code, schema.items.subkind))
            .where(eq(schema.items.id, id))
            .limit(1);
          if (cur && cur.parent !== p.kind) patch.subkind = null;
        }
        if ("isCombineExcluded" in p) patch.isCombineExcluded = p.isCombineExcluded as boolean;
        await tx.update(schema.items).set(patch).where(eq(schema.items.id, id));
      },
    }),
    touches: (id) => [id],
  },
  {
    op: "recipe.add",
    playClass: "C",
    target: "item",
    summary: "A new recipe for the target item, with its parts (f made from, w made with, n depends on, e evolved from)",
    payload: z
      .object({
        label: z.string().max(80).nullable().optional(),
        parts: z.array(PartZ).min(1).max(12),
      })
      .strict() as unknown as z.ZodType<Values>,
    needsSources: true,
    async current(db, itemId) {
      return { recipes: await recipeSigs(db, itemId) };
    },
    async check(db, raw, p, ctx) {
      const itemId = itemRef(raw);
      const parts = normaliseParts(p.parts as unknown[]);
      const items = parts.map((x) => x.item);
      if (new Set(items).size !== items.length) return err("duplicate_part", "each item is a part once");
      if (items.includes(itemId)) return err("self_part", "an item can't be its own part");
      const bad = await checkItems(db, [itemId, ...items], ctx);
      if (bad) return bad;
      const expected = await this.current(db, itemId, {});
      if ((expected!.recipes as string[]).includes(recipeSig(parts))) return err("duplicate_recipe", "the item has that recipe", 409);
      return { payload: { label: trimOrNull((p.label as string | null | undefined) ?? null), parts }, expected: expected!, target: itemId };
    },
    // Adding a recipe never conflicts with other recipes of the item (it
    // goes last), so an earlier recipe.add in the same batch, or an admin's
    // edit, doesn't make it stale: only its own recipe already being there
    // does (T-0768). Proposals filed before this kept their old `expected`.
    matches: (current, _expected, p) => !(current.recipes as string[]).includes(recipeSig(p.parts as Part[])),
    async apply(tx, itemId, p) {
      const [last] = await tx
        .select({ position: schema.recipes.position })
        .from(schema.recipes)
        .where(eq(schema.recipes.itemId, itemId))
        .orderBy(desc(schema.recipes.position))
        .limit(1);
      const [recipe] = await tx
        .insert(schema.recipes)
        .values({ itemId, label: p.label as string | null, position: last ? last.position + 1 : 0 })
        .returning({ id: schema.recipes.id });
      await insertParts(tx, recipe.id, p.parts as Part[]);
    },
    touches: (itemId, p) => [itemId, ...(p.parts as Part[]).map((x) => x.item)],
    addsLinks: async (_db, itemId, p) => (p.parts as Part[]).map((x) => linkKey(itemId, x.type, x.item)),
  },
  {
    op: "recipe.parts",
    playClass: "C",
    target: "recipe",
    summary: "Add or remove a recipe's parts in place (remove names part items); never empties it",
    payload: z
      .object({ add: z.array(PartZ).max(12).optional(), remove: z.array(Ref).max(12).optional() })
      .strict()
      .refine((p) => (p.add?.length ?? 0) + (p.remove?.length ?? 0) > 0, "nothing to change") as unknown as z.ZodType<Values>,
    needsSources: true,
    async current(db, recipeId) {
      return byUuid(recipeId, async () => {
        const [r] = await db.select({ itemId: schema.recipes.itemId }).from(schema.recipes).where(eq(schema.recipes.id, recipeId)).limit(1);
        if (!r) return null;
        const parts = await recipeParts(db, recipeId);
        return { item: r.itemId, parts: parts.map(partSig).sort() };
      });
    },
    async check(db, recipeId, p, ctx) {
      const expected = await this.current(db, recipeId, {});
      if (!expected) return notFound("recipe");
      const add = normaliseParts(p.add as unknown[] | undefined);
      const remove = ((p.remove as string[] | undefined) ?? []).map(itemRef);
      const parts = await recipeParts(db, recipeId);
      const have = new Set(parts.map((x) => x.item));
      const notParts = remove.filter((id) => !have.has(id));
      if (notParts.length) return err("not_a_part", `not parts of this recipe: ${notParts.join(", ")}`);
      if (parts.some((x) => remove.includes(x.item) && x.isCanary)) return err("canary_link", "canary links stay with the owner", 409);
      const adding = add.map((x) => x.item);
      if (new Set(adding).size !== adding.length) return err("duplicate_part", "each item is a part once");
      const already = adding.filter((id) => have.has(id) && !remove.includes(id));
      if (already.length) return err("already_a_part", `already parts: ${already.join(", ")}`, 409);
      if (adding.includes(expected.item as string)) return err("self_part", "an item can't be its own part");
      if (have.size - remove.length + adding.length < 1) return err("empty_recipe", "a recipe keeps at least one part");
      const bad = await checkItems(db, adding, ctx);
      if (bad) return bad;
      return { payload: { add, remove }, expected };
    },
    async apply(tx, recipeId, p) {
      const remove = p.remove as string[];
      if (remove.length) {
        await tx.delete(schema.links).where(and(eq(schema.links.recipeId, recipeId), inArray(schema.links.targetItemId, remove)));
      }
      await insertParts(tx, recipeId, p.add as Part[]);
    },
    touches: (_id, p) => [...(p.add as Part[]).map((x) => x.item), ...(p.remove as string[])],
    async addsLinks(db, recipeId, p) {
      const add = p.add as Part[];
      if (!add.length) return [];
      const [r] = await db.select({ itemId: schema.recipes.itemId }).from(schema.recipes).where(eq(schema.recipes.id, recipeId)).limit(1);
      return r ? add.map((x) => linkKey(r.itemId, x.type, x.item)) : [];
    },
  },
  {
    op: "recipe.reorder",
    playClass: "C",
    target: "item",
    summary: "The order of an item's recipes (the first is the one shown first)",
    payload: z.object({ order: z.array(z.string().uuid()).min(2).max(50) }).strict() as unknown as z.ZodType<Values>,
    async current(db, itemId) {
      const rows = await db
        .select({ id: schema.recipes.id })
        .from(schema.recipes)
        .where(eq(schema.recipes.itemId, itemId))
        .orderBy(asc(schema.recipes.position), asc(schema.recipes.id));
      return { order: rows.map((r) => r.id) };
    },
    async check(db, raw, p) {
      const itemId = itemRef(raw);
      const expected = await this.current(db, itemId, {});
      const now = expected!.order as string[];
      const order = (p.order as string[]).map((x) => x.toLowerCase());
      if (!now.length) return notFound("item with recipes");
      if (order.length !== now.length || [...order].sort().join() !== [...now].sort().join()) {
        return err("not_a_permutation", "order must list each of the item's recipes once");
      }
      if (sameValues(order, now)) return err("no_change", "already in that order", 409);
      return { payload: { order }, expected: expected!, target: itemId };
    },
    async apply(tx, _itemId, p) {
      const order = p.order as string[];
      for (let i = 0; i < order.length; i++) {
        await tx.update(schema.recipes).set({ position: i }).where(eq(schema.recipes.id, order[i]));
      }
    },
    inverse: (_p, expected) => ({ order: expected.order }),
    touches: (itemId) => [itemId],
  },
  {
    op: "theme.members",
    playClass: "C",
    target: "theme",
    summary: "Add or remove a Combine theme's members (the theme's closure applies, as in the theme builder)",
    payload: z
      .object({ add: z.array(Ref).max(200).optional(), remove: z.array(Ref).max(200).optional() })
      .strict()
      .refine((p) => (p.add?.length ?? 0) + (p.remove?.length ?? 0) > 0, "nothing to change") as unknown as z.ZodType<Values>,
    async current(db, code, p) {
      const ids = [...((p.add as string[] | undefined) ?? []), ...((p.remove as string[] | undefined) ?? [])];
      const [theme] = await db.select({ code: schema.combineThemes.code }).from(schema.combineThemes).where(eq(schema.combineThemes.code, code)).limit(1);
      if (!theme) return null;
      const rows = ids.length
        ? await db
            .select({ itemId: schema.itemCombineThemes.itemId })
            .from(schema.itemCombineThemes)
            .where(and(eq(schema.itemCombineThemes.themeCode, code), inArray(schema.itemCombineThemes.itemId, ids)))
        : [];
      return { members: rows.map((r) => r.itemId).sort() };
    },
    async check(db, code, p, ctx) {
      const add = [...new Set(((p.add as string[] | undefined) ?? []).map(itemRef))];
      const remove = [...new Set(((p.remove as string[] | undefined) ?? []).map(itemRef))];
      if (add.some((id) => remove.includes(id))) return err("add_remove_overlap", "an item is both added and removed");
      const payload = { add, remove };
      const expected = await this.current(db, code, payload);
      if (!expected) return notFound("theme");
      const members = new Set(expected.members as string[]);
      const notMembers = remove.filter((id) => !members.has(id));
      if (notMembers.length) return err("not_a_member", `not members: ${notMembers.join(", ")}`);
      const newAdds = add.filter((id) => !members.has(id));
      if (!newAdds.length && !remove.length) return err("no_change", "they are all members", 409);
      const bad = await checkItems(db, add, ctx);
      if (bad) return bad;
      return { payload, expected };
    },
    async apply(tx, code, p) {
      const [theme] = await tx
        .select({ code: schema.combineThemes.code, closureConfig: schema.combineThemes.closureConfig })
        .from(schema.combineThemes)
        .where(eq(schema.combineThemes.code, code))
        .limit(1);
      const plan = await planMembership(tx, theme, p.add as string[], p.remove as string[], true);
      await writeMembership(tx, code, plan);
    },
    touches: (_code, p) => [...(p.add as string[]), ...(p.remove as string[])],
  },
];
