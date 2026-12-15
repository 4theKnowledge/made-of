/**
 * What a proposal's target is, in words, for the /admin/kb cockpit and the
 * MCP (T-0689): the item's name, a link as `from —type→ to`, a recipe's
 * owner and parts, and the sources a proposal cites.
 */

import { inArray } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { itemIdForSlug } from "@/data/rows";
import { KB_OPS } from "@/lib/kb-ops/ops";

export interface TileView {
  name: string;
  tier: string;
  kind: string;
  symbol: string | null;
  /** What players see with no pictogram of its own: its kind's. */
  fallback: string | null;
}

/** A link's end (T-0753): the item, with its own pictogram if it has one. */
export type EndView = TileView & { id: string; pictogram: string | null };

export interface TargetView {
  title: string;
  detail: string | null;
  href: string | null;
  /** For pictogram previews: the item drawn as a tile. */
  tile: TileView | null;
  /** A link-backed target (a link, its evidence or note, T-0753): its two
   *  items as tiles, `from` <word> `to`. */
  ends?: { from: EndView; word: string; to: EndView } | null;
  /** A source (T-0753, T-0776): what uses it in the same set, in words:
   *  the links whose evidence cites it, then the proposals that list it as
   *  their source ("<target> (<what>)"). Empty: nothing here uses it. */
  citedBy?: string[];
}

export interface SourceView {
  code: string;
  title: string;
  kind: string;
  year: number | null;
  url: string | null;
  /** Added by a proposal in this batch, not yet in the knowledge base. */
  proposed: boolean;
}

/** An item a proposal's payload names (a part, a member, a link's end). */
export interface ItemName {
  name: string;
  /** live, draft or review; `new` when an item.add in the batch creates it. */
  status: string;
}

type P = { op: string; target: string; payload: unknown; expected?: unknown; sources?: string[] | null };

/** Item ids a proposal's payload or expected values name. */
function payloadItems(p: P): string[] {
  const v = (p.payload ?? {}) as Record<string, unknown>;
  const e = (p.expected ?? {}) as Record<string, unknown>;
  const ids: string[] = [];
  const strs = (x: unknown) => (Array.isArray(x) ? x.filter((y): y is string => typeof y === "string") : []);
  const parts = (x: unknown) => (Array.isArray(x) ? x.map((y) => (y as { item?: string }).item).filter((y): y is string => !!y) : []);
  if (typeof v.to === "string") ids.push(v.to);
  if (typeof v.part === "string") ids.push(v.part);
  ids.push(...parts(v.parts), ...parts(v.add), ...strs(v.remove), ...strs(v.add));
  if (typeof e.from === "string") ids.push(e.from);
  if (typeof e.to === "string") ids.push(e.to);
  if (typeof e.item === "string") ids.push(e.item);
  for (const sig of [...strs(e.parts), ...strs(e.recipes).flatMap((r) => r.split("+"))]) {
    const id = sig.split(":")[1];
    if (id) ids.push(id);
  }
  return ids;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuids = (xs: string[]) => [...new Set(xs.filter((x) => UUID.test(x)))];
const key = (kind: string, id: string) => `${kind}:${id}`;

/** Short words for what a proposal does, for a source's "backs" list. */
const OP_WORD: Record<string, string> = {
  "item.add": "new item",
  "item.publish": "publish",
  "recipe.add": "recipe",
  "recipe.parts": "recipe parts",
  "link.add": "link",
  "evidence.part": "evidence",
  "link.note": "note",
  "link.confidence": "confidence",
  "item.text": "text",
  "item.fact_confirm": "fact confirmed",
  "item.subkind": "sub-kind",
  "theme.members": "members",
};

const LINK_WORD: Record<string, string> = { f: "made from", w: "made with", n: "depends on", s: "comes from", e: "evolved from" };

/** Views keyed `<target kind>:<target>`, plus every cited source by code. */
export async function describeProposals(
  proposals: P[],
): Promise<{ targets: Record<string, TargetView>; sources: Record<string, SourceView>; items: Record<string, ItemName> }> {
  const db = getDb();
  const want: Record<string, string[]> = { item: [], link: [], recipe: [], evidence: [], kind: [], theme: [], source: [] };
  const cited = new Set<string>();
  const proposedSources = new Map<string, Record<string, unknown>>();
  for (const p of proposals) {
    const spec = KB_OPS.get(p.op);
    if (!spec) continue;
    want[spec.target].push(p.target);
    for (const c of spec.cites?.(p.payload as Record<string, unknown>) ?? []) cited.add(c);
    if (p.op === "source.add") proposedSources.set(p.target, p.payload as Record<string, unknown>);
  }

  const targets: Record<string, TargetView> = {};

  // Evidence → its link; recipes and links → their items.
  const evidence = uuids(want.evidence).length
    ? await db
        .select({ id: schema.linkEvidence.id, linkId: schema.linkEvidence.linkId, summary: schema.linkEvidence.summary })
        .from(schema.linkEvidence)
        .where(inArray(schema.linkEvidence.id, uuids(want.evidence)))
    : [];
  const linkIds = uuids([...want.link, ...evidence.map((e) => e.linkId)]);
  const links = linkIds.length
    ? await db
        .select({
          id: schema.links.id,
          type: schema.links.type,
          confidence: schema.links.confidence,
          itemId: schema.links.itemId,
          recipeId: schema.links.recipeId,
          targetItemId: schema.links.targetItemId,
        })
        .from(schema.links)
        .where(inArray(schema.links.id, linkIds))
    : [];
  const recipeIds = uuids([...want.recipe, ...links.flatMap((l) => (l.recipeId ? [l.recipeId] : []))]);
  const recipes = recipeIds.length
    ? await db
        .select({ id: schema.recipes.id, itemId: schema.recipes.itemId, label: schema.recipes.label })
        .from(schema.recipes)
        .where(inArray(schema.recipes.id, recipeIds))
    : [];
  const recipeParts = recipeIds.length
    ? await db
        .select({ recipeId: schema.links.recipeId, type: schema.links.type, targetItemId: schema.links.targetItemId })
        .from(schema.links)
        .where(inArray(schema.links.recipeId, recipeIds))
    : [];
  const recipeOwner = new Map(recipes.map((r) => [r.id, r.itemId]));
  // Items an item.add in these proposals creates, by the id later ones use.
  const created = new Map<string, string>();
  for (const p of proposals) {
    if (p.op === "item.add") created.set(itemIdForSlug(p.target), String((p.payload as { name?: unknown }).name ?? p.target));
  }
  const named = proposals.flatMap(payloadItems);
  const itemIds = uuids([
    ...named,
    ...want.item,
    ...recipes.map((r) => r.itemId),
    ...links.flatMap((l) => [l.targetItemId, ...(l.itemId ? [l.itemId] : [])]),
    ...recipeParts.map((r) => r.targetItemId),
  ]);
  const items = itemIds.length
    ? await db
        .select({
          id: schema.items.id,
          name: schema.items.name,
          tier: schema.items.tier,
          kind: schema.items.kind,
          symbol: schema.items.symbol,
          status: schema.items.status,
          pictogram: schema.items.pictogram,
        })
        .from(schema.items)
        .where(inArray(schema.items.id, itemIds))
    : [];
  const item = new Map(items.map((i) => [i.id, i]));
  const kindCodes = [...new Set([...items.map((i) => i.kind), ...want.kind])];
  const kindRows = kindCodes.length
    ? await db
        .select({ code: schema.kinds.code, label: schema.kinds.label, pictogram: schema.kinds.pictogram })
        .from(schema.kinds)
        .where(inArray(schema.kinds.code, kindCodes))
    : [];
  const kindSvg = new Map(kindRows.map((k) => [k.code, k.pictogram]));
  const nameOf = (id: string | null | undefined) => (id && item.get(id)?.name) || "(missing item)";

  for (const id of want.item) {
    const i = item.get(id);
    const made = created.get(UUID.test(id) ? id : itemIdForSlug(id));
    if (!i && made) {
      targets[key("item", id)] = { title: made, detail: "new item, created as a draft by this batch", href: null, tile: null };
      continue;
    }
    targets[key("item", id)] = i
      ? {
          title: i.name,
          detail: `${i.kind}, tier ${i.tier}${i.status === "live" ? "" : `, ${i.status}`}`,
          href: `/admin/items/${id}`,
          tile: { name: i.name, tier: i.tier, kind: i.kind, symbol: i.symbol, fallback: kindSvg.get(i.kind) ?? null },
        }
      : { title: "(missing item)", detail: id, href: null, tile: null };
  }
  const tileOf = (id: string | null | undefined): EndView | null => {
    const i = id ? item.get(id) : undefined;
    return i ? { id: i.id, name: i.name, tier: i.tier, kind: i.kind, symbol: i.symbol, fallback: kindSvg.get(i.kind) ?? null, pictogram: i.pictogram } : null;
  };
  const linkView = (id: string): TargetView => {
    const l = links.find((x) => x.id === id);
    if (!l) return { title: "(missing link)", detail: id, href: null, tile: null };
    const from = l.recipeId ? recipeOwner.get(l.recipeId) : l.itemId;
    const word = LINK_WORD[l.type] ?? l.type;
    const a = tileOf(from);
    const b = tileOf(l.targetItemId);
    return {
      title: `${nameOf(from)} ${word} ${nameOf(l.targetItemId)}`,
      detail: `${l.recipeId ? "recipe" : "item-level"} ${l.type} link, ${l.confidence}`,
      href: from ? `/admin/items/${from}` : null,
      tile: null,
      ends: a && b ? { from: a, word, to: b } : null,
    };
  };
  for (const id of want.link) targets[key("link", id)] = linkView(id);
  for (const id of want.evidence) {
    const e = evidence.find((x) => x.id === id);
    targets[key("evidence", id)] = e
      ? { ...linkView(e.linkId), detail: `evidence: ${e.summary.slice(0, 160)}` }
      : { title: "(missing evidence)", detail: id, href: null, tile: null };
  }
  for (const id of want.recipe) {
    const r = recipes.find((x) => x.id === id);
    const parts = recipeParts.filter((x) => x.recipeId === id).map((x) => `${nameOf(x.targetItemId)} (${x.type})`);
    targets[key("recipe", id)] = r
      ? { title: `Recipe for ${nameOf(r.itemId)}`, detail: parts.join(" + ") || "no parts", href: `/admin/items/${r.itemId}`, tile: null }
      : { title: "(missing recipe)", detail: id, href: null, tile: null };
  }
  if (want.kind.length) {
    for (const code of want.kind) {
      const k = kindRows.find((r) => r.code === code);
      const added = proposals.find((p) => p.op === "kind.add" && p.target === code);
      if (!k && added) {
        const a = added.payload as { label?: unknown; parent?: unknown };
        targets[key("kind", code)] = { title: `Sub-kind: ${String(a.label ?? code)}`, detail: `new sub-kind of ${String(a.parent ?? "?")}`, href: "/admin/kinds", tile: null };
        continue;
      }
      targets[key("kind", code)] = {
        title: k ? `Kind: ${k.label}` : `(missing kind ${code})`,
        detail: code,
        href: "/admin/kinds",
        tile: k ? { name: "__kind__", tier: "N", kind: code, symbol: null, fallback: null } : null,
      };
    }
  }
  if (want.theme.length) {
    const rows = await db
      .select({ code: schema.combineThemes.code, label: schema.combineThemes.label })
      .from(schema.combineThemes)
      .where(inArray(schema.combineThemes.code, want.theme));
    for (const code of want.theme) {
      const t = rows.find((r) => r.code === code);
      targets[key("theme", code)] = {
        title: t ? `Theme: ${t.label}` : `(missing theme ${code})`,
        detail: code,
        href: `/admin/combine/themes/${encodeURIComponent(code)}`,
        tile: null,
      };
    }
  }

  const codes = [...new Set([...cited, ...want.source])];
  const sources: Record<string, SourceView> = {};
  if (codes.length) {
    const rows = await db
      .select({
        code: schema.sources.code,
        title: schema.sources.title,
        kind: schema.sources.kind,
        year: schema.sources.year,
        url: schema.sources.url,
      })
      .from(schema.sources)
      .where(inArray(schema.sources.code, codes));
    for (const r of rows) sources[r.code] = { ...r, proposed: false };
  }
  for (const [code, s] of proposedSources) {
    sources[code] ??= {
      code,
      title: String(s.title ?? code),
      kind: String(s.kind ?? ""),
      year: typeof s.year === "number" ? s.year : null,
      url: typeof s.url === "string" ? s.url : null,
      proposed: true,
    };
  }
  // What uses each source here (T-0753, T-0776): a new source is tied to
  // nothing by itself. Evidence that cites it says which link it backs;
  // a proposal that lists it as its own source (a new item, recipe or
  // publish, whose links don't exist yet to carry evidence) is backed by it.
  const citers = new Map<string, Set<string>>();
  const backs = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, c: string, title: string) => {
    if (!m.has(c)) m.set(c, new Set());
    m.get(c)!.add(title);
  };
  for (const p of proposals) {
    const spec = KB_OPS.get(p.op);
    const t = spec ? targets[key(spec.target, p.target)] : undefined;
    if (!t) continue;
    const viaEvidence = new Set(spec?.cites?.(p.payload as Record<string, unknown>) ?? []);
    for (const c of viaEvidence) add(citers, c, t.title);
    for (const c of p.sources ?? []) if (!viaEvidence.has(c)) add(backs, c, `${t.title} (${OP_WORD[p.op] ?? p.op})`);
  }
  for (const code of want.source) {
    const s = sources[code];
    const links = [...(citers.get(code) ?? [])];
    const props = [...(backs.get(code) ?? [])];
    const citedBy = [...links, ...props];
    const uses = [
      links.length ? `cited by ${links.length} ${links.length === 1 ? "link" : "links"}` : null,
      props.length ? `backs ${props.length} ${props.length === 1 ? "proposal" : "proposals"}` : null,
    ].filter(Boolean);
    targets[key("source", code)] = {
      title: s ? `Source: ${s.title}` : `Source ${code}`,
      detail: uses.length ? `${code} · ${uses.join(", ")} here` : `${code} · nothing here uses it`,
      href: s?.url ?? null,
      tile: null,
      citedBy,
    };
  }
  const names: Record<string, ItemName> = {};
  for (const id of uuids(named)) {
    const i = item.get(id);
    if (i) names[id] = { name: i.name, status: i.status };
    else if (created.has(id)) names[id] = { name: created.get(id)!, status: "new" };
  }
  return { targets, sources, items: names };
}

/** The target key a proposal's view is filed under. */
export function targetKey(p: { op: string; target: string }): string {
  return key(KB_OPS.get(p.op)?.target ?? "item", p.target);
}
