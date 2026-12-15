/**
 * The shape every knowledge-base operation shares (T-0689, T-0695; KB
 * playbook 5.3 and G11), and the helpers the neutral ops (./ops) and the
 * play-affecting ops (./play-ops) both use.
 */

import { eq, inArray, or } from "drizzle-orm";
import type { z } from "zod";
import { schema } from "@/db/client";
import type { KbPlayClass } from "@/db/schema";
import { itemIdForSlug } from "@/data/rows";
import type { Exec, Tx } from "@/lib/kb-evidence";

export type Values = Record<string, unknown>;

export interface OpError {
  error: string;
  message: string;
  status: number;
}

/** What earlier proposals in the same batch will add, so a later one may
 *  rely on it: evidence citing a source added before it, a link or recipe
 *  using an item created before it. */
export interface OpContext {
  pendingSources: Set<string>;
  /** Ids of items an earlier `item.add` creates. */
  pendingItems: Set<string>;
  /** Links earlier proposals add, as `linkKey`s (U12, T-0774). */
  pendingLinks: Set<string>;
  /** Sub-kinds an earlier `kind.add` creates: code → parent (T-0802). */
  pendingKinds: Map<string, string>;
}

export const emptyContext = (): OpContext => ({
  pendingSources: new Set(),
  pendingItems: new Set(),
  pendingLinks: new Set(),
  pendingKinds: new Map(),
});

/** A link named by its ends: the item it belongs to (a recipe's output, or
 *  an item-level link's `from`), its type and the part or `to` item. */
export const linkKey = (item: string, type: string, part: string) => `${item}|${type}|${part}`;

export type TargetKind = "item" | "link" | "recipe" | "evidence" | "kind" | "theme" | "source";

export interface Checked {
  payload: Values;
  expected: Values;
  /** The target in canonical form (an item's slug becomes its id). */
  target?: string;
}

export interface OpSpec {
  op: string;
  playClass: KbPlayClass;
  target: TargetKind;
  /** One line for tool descriptions and the cockpit. */
  summary: string;
  payload: z.ZodType<Values>;
  check(db: Exec, target: string, payload: Values, ctx: OpContext): Promise<Checked | OpError>;
  current(db: Exec, target: string, payload: Values): Promise<Values | null>;
  apply(tx: Tx, target: string, payload: Values): Promise<void>;
  /** Whether `current` at approval still matches what was captured at
   *  filing (default: equal). An op that can't conflict with other edits
   *  to its target narrows it (recipe.add: only its own recipe appearing
   *  makes it stale, T-0768). */
  matches?(current: Values, expected: Values, payload: Values): boolean;
  /** The payload that undoes it (and the op, when another op undoes it). */
  inverse?(payload: Values, expected: Values): Values;
  inverseOp?: string;
  /** What `current` reads once the payload is applied (default: the
   *  payload), to tell whether a revert would clobber a later change. */
  applied?(payload: Values): Values;
  /** Source codes the payload cites (for dependency checks). */
  cites?(payload: Values): string[];
  /** The proposal must cite at least one source (recipes, confidence). */
  needsSources?: boolean;
  /** Item ids this op creates, for later proposals in the batch. */
  creates?(target: string, payload: Values): string[];
  /** Links the op adds, as `linkKey`s, so evidence later in the batch may
   *  name them before they exist (U12, T-0774). */
  addsLinks?(db: Exec, target: string, payload: Values): Promise<string[]>;
  /** Item ids the op touches (for the impact report's theme lookup). */
  touches?(target: string, payload: Values): string[];
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isOpError = (v: unknown): v is OpError =>
  !!v && typeof v === "object" && "error" in v && "status" in v;

export const err = (error: string, message: string, status = 400): OpError => ({ error, message, status });
export const notFound = (what: string) => err("not_found", `${what} not found`, 404);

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
export const pick = (row: Values, payload: Values): Values =>
  Object.fromEntries(Object.keys(payload).map((k) => [k, row[k] ?? null]));

export const nonEmpty = (p: object) => Object.keys(p).length > 0;

export const byUuid = <T>(target: string, run: () => Promise<T | null>): Promise<T | null> =>
  UUID.test(target) ? run() : Promise.resolve(null);

/** An item reference as an agent writes it: an id, or a slug (an item's
 *  id is its slug's UUIDv5, so a slug names an item created earlier in the
 *  batch before it exists). */
export function itemRef(ref: string): string {
  const r = ref.trim();
  return UUID.test(r) ? r.toLowerCase() : itemIdForSlug(r.toLowerCase());
}

export interface ItemRow {
  id: string;
  name: string;
  status: string;
  tier: string;
  kind: string;
  isCanary: boolean;
  isCombineExcluded: boolean;
}

/** Items by id; those an earlier proposal creates count as drafts. */
export async function resolveItems(db: Exec, ids: string[], ctx: OpContext): Promise<Map<string, ItemRow | "pending">> {
  const out = new Map<string, ItemRow | "pending">();
  const uniq = [...new Set(ids)];
  if (uniq.length) {
    const rows = await db
      .select({
        id: schema.items.id,
        name: schema.items.name,
        status: schema.items.status,
        tier: schema.items.tier,
        kind: schema.items.kind,
        isCanary: schema.items.isCanary,
        isCombineExcluded: schema.items.isCombineExcluded,
      })
      .from(schema.items)
      .where(inArray(schema.items.id, uniq));
    for (const r of rows) out.set(r.id, r);
  }
  for (const id of uniq) if (!out.has(id) && ctx.pendingItems.has(id)) out.set(id, "pending");
  return out;
}

/** The refs among `ids` that name no item, existing or pending. */
export async function missingItems(db: Exec, ids: string[], ctx: OpContext): Promise<string[]> {
  const found = await resolveItems(db, ids, ctx);
  return [...new Set(ids)].filter((id) => !found.has(id));
}

/** A kind an item may have as its `kind`: it exists and is top-level, not
 *  a sub-kind (T-0802). Combine reads items.kind, so a sub-kind there would
 *  drop the item out of kind and ship missions. */
export async function topKindError(db: Exec, code: string): Promise<OpError | null> {
  const [row] = await db
    .select({ code: schema.kinds.code, parent: schema.kinds.parent })
    .from(schema.kinds)
    .where(eq(schema.kinds.code, code))
    .limit(1);
  if (!row) return err("unknown_kind", `no kind ${code}`, 404);
  if (row.parent) return err("subkind_as_kind", `${code} is a sub-kind of ${row.parent}: set kind ${row.parent} and subkind ${code}`);
  return null;
}

/** Does an item with this slug or name exist? */
export async function itemTaken(db: Exec, slug: string, name: string): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.items.id })
    .from(schema.items)
    .where(or(eq(schema.items.slug, slug), eq(schema.items.name, name), eq(schema.items.id, itemIdForSlug(slug))))
    .limit(1);
  return !!row;
}

/** An edit op over one row's plain fields: check = normalise + exists + changes something. */
export function fieldEdit(opts: {
  op: string;
  playClass?: OpSpec["playClass"];
  target: TargetKind;
  summary: string;
  payload: z.ZodType<Values>;
  normalise?: (p: Values) => Values | OpError;
  load: (db: Exec, target: string) => Promise<Values | null>;
  what: string;
  extra?: (db: Exec, target: string, p: Values) => Promise<OpError | null>;
  write: (tx: Tx, target: string, p: Values) => Promise<void>;
  canonical?: (target: string) => string;
}): OpSpec {
  const current = async (db: Exec, target: string, payload: Values) => {
    const row = await opts.load(db, target);
    return row ? pick(row, payload) : null;
  };
  return {
    op: opts.op,
    playClass: opts.playClass ?? "N",
    target: opts.target,
    summary: opts.summary,
    payload: opts.payload,
    current,
    async check(db, rawTarget, raw) {
      const target = opts.canonical ? opts.canonical(rawTarget) : rawTarget;
      const payload = opts.normalise ? opts.normalise(raw) : raw;
      if (isOpError(payload)) return payload;
      const expected = await current(db, target, payload);
      if (!expected) return notFound(opts.what);
      if (sameValues(expected, payload)) return err("no_change", "it already has these values", 409);
      const bad = opts.extra ? await opts.extra(db, target, payload) : null;
      return bad ?? { payload, expected, target };
    },
    apply: opts.write,
    inverse: (_payload, expected) => expected,
  };
}
