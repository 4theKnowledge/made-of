/**
 * Knowledge-base audits for the KB MCP (T-0687, playbook section 6.2).
 *
 * Pure functions over a row-shaped projection of the KB (`AuditInput`,
 * loaded by ./load.ts), so they are tested without a database. Each audit
 * returns findings (one per problem, most severe first) and a summary of
 * counts. Nothing here reads player tables.
 *
 * Shared rules come from where play defines them: recipe parts and
 * playability from src/combine/parts.ts, theme reachability from
 * @made-of/core/combine/theme-validator, the invariant audit from
 * src/data/invariants.ts, pictogram rules from the sanitiser.
 */

import { BOARD_CELLS, collectRecipeParts, isEndgameSize, isPlayableRecipe, MAX_INGREDIENT_PARTS } from "@/combine/parts";
import { validateTheme } from "@made-of/core/combine/theme-validator";
import { sanitisePictogram } from "@made-of/core/pictograms/sanitise";
import type { GraphAudit } from "@/data/invariants";
import { factRecipeKey, type FactLink } from "@/lib/fact-stamp";

export type Severity = "error" | "warning" | "info";

export interface AuditItem {
  id: string;
  slug: string;
  name: string;
  tier: string;
  kind: string;
  status: "draft" | "review" | "live";
  isCanary: boolean;
  isCombineExcluded: boolean;
  pictogram: string | null;
  /** Element symbol: the tile shows it instead of a pictogram. */
  symbol?: string | null;
  fact?: string;
  /** The recipes the fact was written against (T-0788); null: never stamped. */
  factRecipeKey?: string | null;
  /** A sub-kind of `kind` (T-0802), or null. */
  subkind?: string | null;
}

export interface AuditKind {
  code: string;
  label: string;
  description: string | null;
  /** Set on a sub-kind: its top-level kind. */
  parent: string | null;
}

export interface AuditRecipe {
  id: string;
  itemId: string;
  position: number;
}

export interface AuditLink {
  id: string;
  type: "f" | "w" | "n" | "s" | "e";
  recipeId: string | null;
  itemId: string | null;
  targetItemId: string;
  confidence: "established" | "strong" | "debated" | "hypothesis";
  isCanary: boolean;
}

export interface AuditEvidence {
  id: string;
  linkId: string;
  stance: "supports" | "contradicts";
  sourceIds: string[];
}

export interface AuditSource {
  id: string;
  code: string;
  url: string | null;
}

export interface AuditTheme {
  code: string;
  label: string;
  isPublished: boolean;
}

export interface AuditInput {
  items: AuditItem[];
  recipes: AuditRecipe[];
  links: AuditLink[];
  evidence: AuditEvidence[];
  sources: AuditSource[];
  themes: AuditTheme[];
  /** Theme code → member item ids. */
  members: Map<string, Set<string>>;
  /** Top-level kind code → fallback pictogram (null when the kind has none). */
  kinds: Map<string, string | null>;
  /** Every kind and sub-kind, for the kinds audit (T-0802). */
  kindRows?: AuditKind[];
  /** The id each slug should have (UUIDv5), injected so this module stays
   *  free of the seed code. */
  idForSlug: (slug: string) => string;
  /** The invariant audit (big bang reach, dead-end raws), from auditDb. */
  invariants: GraphAudit;
}

export interface ItemRef {
  id: string;
  slug: string;
  name: string;
}

export interface Finding {
  code: string;
  severity: Severity;
  message: string;
  item?: ItemRef;
  linkId?: string;
  recipeId?: string;
  theme?: string;
  /** Codes of published themes the item is in: high-traffic items first. */
  themes?: string[];
  detail?: Record<string, unknown>;
}

export interface AuditResult {
  findings: Finding[];
  summary: Record<string, unknown>;
}

export interface AuditOptions {
  /** Only findings about items in this theme (and, for theme-scoped audits,
   *  only this theme). */
  theme?: string;
}

export const AUDIT_NAMES = [
  "evidence",
  "confidence",
  "promotions",
  "reachability",
  "orphans",
  "duplicates",
  "pictograms",
  "canaries",
  "recipe-shape",
  "ids",
  "facts",
  "kinds",
] as const;
export type AuditName = (typeof AUDIT_NAMES)[number];

export function isAuditName(s: string): s is AuditName {
  return (AUDIT_NAMES as readonly string[]).includes(s);
}

/* ---------- shared indexes ---------- */

interface Index {
  input: AuditInput;
  item: Map<string, AuditItem>;
  live: Map<string, AuditItem>;
  recipesByItem: Map<string, AuditRecipe[]>;
  recipeOwner: Map<string, string>;
  linksByRecipe: Map<string, AuditLink[]>;
  evidenceByLink: Map<string, AuditEvidence[]>;
  publishedThemesOf: Map<string, string[]>;
  themesOf: Map<string, string[]>;
}

const cache = new WeakMap<AuditInput, Index>();

function index(input: AuditInput): Index {
  const hit = cache.get(input);
  if (hit) return hit;
  const item = new Map(input.items.map((i) => [i.id, i]));
  const live = new Map(input.items.filter((i) => i.status === "live").map((i) => [i.id, i]));
  const recipesByItem = new Map<string, AuditRecipe[]>();
  const recipeOwner = new Map<string, string>();
  for (const r of [...input.recipes].sort((a, b) => a.position - b.position)) {
    recipeOwner.set(r.id, r.itemId);
    const list = recipesByItem.get(r.itemId) ?? [];
    list.push(r);
    recipesByItem.set(r.itemId, list);
  }
  const linksByRecipe = new Map<string, AuditLink[]>();
  for (const l of input.links) {
    if (!l.recipeId) continue;
    const list = linksByRecipe.get(l.recipeId) ?? [];
    list.push(l);
    linksByRecipe.set(l.recipeId, list);
  }
  const evidenceByLink = new Map<string, AuditEvidence[]>();
  for (const e of input.evidence) {
    const list = evidenceByLink.get(e.linkId) ?? [];
    list.push(e);
    evidenceByLink.set(e.linkId, list);
  }
  const published = new Set(input.themes.filter((t) => t.isPublished).map((t) => t.code));
  const themesOf = new Map<string, string[]>();
  const publishedThemesOf = new Map<string, string[]>();
  for (const [code, ids] of input.members) {
    for (const id of ids) {
      themesOf.set(id, [...(themesOf.get(id) ?? []), code]);
      if (published.has(code)) publishedThemesOf.set(id, [...(publishedThemesOf.get(id) ?? []), code]);
    }
  }
  const idx = { input, item, live, recipesByItem, recipeOwner, linksByRecipe, evidenceByLink, publishedThemesOf, themesOf };
  cache.set(input, idx);
  return idx;
}

function ref(i: AuditItem): ItemRef {
  return { id: i.id, slug: i.slug, name: i.name };
}

/** The item a link hangs off: the recipe's owner, or its own item. */
function linkSource(idx: Index, l: AuditLink): string | null {
  return l.recipeId ? (idx.recipeOwner.get(l.recipeId) ?? null) : l.itemId;
}

/** A link whose two ends are live. */
function isLiveLink(idx: Index, l: AuditLink): boolean {
  const src = linkSource(idx, l);
  return !!src && idx.live.has(src) && idx.live.has(l.targetItemId);
}

/** Combine's view of a recipe: deduped f/w/n/e parts, self-ref dropped. */
export function recipeParts(idx: { linksByRecipe: Map<string, AuditLink[]> }, recipe: AuditRecipe) {
  const edges = (idx.linksByRecipe.get(recipe.id) ?? []).map((l) => ({ type: l.type, targetId: l.targetItemId }));
  return collectRecipeParts(edges, recipe.itemId);
}

function inTheme(idx: Index, opts: AuditOptions, itemId: string | null | undefined): boolean {
  if (!opts.theme) return true;
  return !!itemId && !!idx.input.members.get(opts.theme)?.has(itemId);
}

const SEVERITY_RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/** Most severe first, then items in more published themes, then by name. */
function sortFindings(findings: Finding[]): Finding[] {
  return findings.sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      (b.themes?.length ?? 0) - (a.themes?.length ?? 0) ||
      (a.item?.name ?? a.theme ?? "").localeCompare(b.item?.name ?? b.theme ?? "") ||
      a.code.localeCompare(b.code),
  );
}

function withItem(idx: Index, id: string | null | undefined): Pick<Finding, "item" | "themes"> {
  const it = id ? idx.item.get(id) : undefined;
  if (!it) return {};
  return { item: ref(it), themes: idx.publishedThemesOf.get(it.id) ?? [] };
}

function linkLabel(idx: Index, l: AuditLink): string {
  const src = linkSource(idx, l);
  const from = src ? idx.item.get(src)?.name : "?";
  const to = idx.item.get(l.targetItemId)?.name ?? "?";
  return `${from} ${l.type} ${to}${l.recipeId ? " (recipe)" : ""}`;
}

/* ---------- audits ---------- */

/** Links with no evidence or a single source; evidence with no source;
 *  cited sources with no url. Canary links are left out. */
export function auditEvidence(input: AuditInput, opts: AuditOptions = {}): AuditResult {
  const idx = index(input);
  const findings: Finding[] = [];
  let links = 0;
  let withEvidence = 0;
  for (const l of input.links) {
    if (l.isCanary || !isLiveLink(idx, l)) continue;
    const src = linkSource(idx, l);
    if (!inTheme(idx, opts, src)) continue;
    links++;
    const ev = idx.evidenceByLink.get(l.id) ?? [];
    const base = { linkId: l.id, ...withItem(idx, src) };
    if (ev.length === 0) {
      findings.push({ code: "no_evidence", severity: "warning", message: `No evidence: ${linkLabel(idx, l)}`, ...base });
      continue;
    }
    withEvidence++;
    for (const e of ev) {
      if (e.sourceIds.length === 0) {
        findings.push({
          code: "evidence_without_source",
          severity: "warning",
          message: `Evidence cites no source: ${linkLabel(idx, l)}`,
          ...base,
          detail: { evidenceId: e.id },
        });
      }
    }
    const distinct = new Set(ev.flatMap((e) => e.sourceIds));
    if (!ev.some((e) => e.stance === "supports")) {
      findings.push({ code: "no_supporting_evidence", severity: "warning", message: `Only contradicting evidence: ${linkLabel(idx, l)}`, ...base });
    } else if (distinct.size === 1) {
      findings.push({ code: "single_source", severity: "info", message: `One source only: ${linkLabel(idx, l)}`, ...base });
    }
  }
  const cited = new Set(input.evidence.flatMap((e) => e.sourceIds));
  if (!opts.theme) {
    for (const s of input.sources) {
      if (!s.url && cited.has(s.id)) {
        findings.push({ code: "source_without_url", severity: "info", message: `Source has no url: ${s.code}`, detail: { sourceId: s.id, code: s.code } });
      }
    }
  }
  return { findings: sortFindings(findings), summary: { links, withEvidence, withoutEvidence: links - withEvidence } };
}

/** Low-confidence links, and confident links with contradicting evidence. */
export function auditConfidence(input: AuditInput, opts: AuditOptions = {}): AuditResult {
  const idx = index(input);
  const findings: Finding[] = [];
  const byLevel: Record<string, number> = { established: 0, strong: 0, debated: 0, hypothesis: 0 };
  for (const l of input.links) {
    if (l.isCanary || !isLiveLink(idx, l)) continue;
    const src = linkSource(idx, l);
    if (!inTheme(idx, opts, src)) continue;
    byLevel[l.confidence]++;
    const base = { linkId: l.id, ...withItem(idx, src), detail: { confidence: l.confidence } };
    if (l.confidence === "debated" || l.confidence === "hypothesis") {
      findings.push({ code: "low_confidence", severity: "info", message: `${l.confidence}: ${linkLabel(idx, l)}`, ...base });
    }
    const ev = idx.evidenceByLink.get(l.id) ?? [];
    if ((l.confidence === "established" || l.confidence === "strong") && ev.some((e) => e.stance === "contradicts")) {
      findings.push({
        code: "contradicted_but_confident",
        severity: "warning",
        message: `${l.confidence} despite contradicting evidence: ${linkLabel(idx, l)}`,
        ...base,
      });
    }
  }
  return { findings: sortFindings(findings), summary: { byConfidence: byLevel } };
}

/** One-ingredient recipes (promotes), items only makeable by promote, and
 *  promote chains. Theme-scoped like the bundle when `theme` is given: a
 *  recipe counts only if its item and every part are members. */
export function auditPromotions(input: AuditInput, opts: AuditOptions = {}): AuditResult {
  const idx = index(input);
  const findings: Finding[] = [];
  const members = opts.theme ? input.members.get(opts.theme) : null;
  const ok = (id: string) => idx.live.has(id) && (!members || members.has(id));

  let recipes = 0;
  let promotes = 0;
  const promoteOnly = new Set<string>();
  const partnerCount = new Map<string, number>();
  const promoteOf = new Map<string, string[]>();
  for (const [itemId, list] of idx.recipesByItem) {
    if (!ok(itemId)) continue;
    let playable = 0;
    let single = 0;
    for (const r of list) {
      const parts = recipeParts(idx, r);
      if (!isPlayableRecipe(parts) || !parts.all.every(ok)) continue;
      playable++;
      recipes++;
      if (parts.all.length === 1) {
        single++;
        promotes++;
        const part = parts.all[0];
        partnerCount.set(part, (partnerCount.get(part) ?? 0) + 1);
        promoteOf.set(itemId, [...(promoteOf.get(itemId) ?? []), part]);
        findings.push({
          code: "promote",
          severity: "info",
          message: `${idx.item.get(part)?.name ?? part} → ${idx.item.get(itemId)?.name}`,
          recipeId: r.id,
          ...withItem(idx, itemId),
          detail: { part, position: r.position },
        });
      }
    }
    if (playable > 0 && single === playable) promoteOnly.add(itemId);
  }
  for (const itemId of promoteOnly) {
    findings.push({
      code: "promote_only",
      severity: "warning",
      message: `Only made by promoting: ${idx.item.get(itemId)?.name}`,
      ...withItem(idx, itemId),
    });
  }
  for (const [itemId, parts] of promoteOf) {
    for (const p of parts) {
      if (promoteOnly.has(p)) {
        findings.push({
          code: "promote_chain",
          severity: "warning",
          message: `Promote chain: ${idx.item.get(p)?.name} is itself only promoted, then promotes to ${idx.item.get(itemId)?.name}`,
          ...withItem(idx, itemId),
          detail: { part: p },
        });
      }
    }
  }
  const topPartners = [...partnerCount]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([id, n]) => ({ id, name: idx.item.get(id)?.name, promotes: n }));
  return {
    findings: sortFindings(findings),
    summary: {
      theme: opts.theme ?? null,
      recipes,
      promotes,
      promoteShare: recipes ? Math.round((promotes / recipes) * 1000) / 10 : 0,
      promoteOnlyItems: promoteOnly.size,
      topPartners,
    },
  };
}

/** `validateTheme` per published theme (or the one asked for), plus
 *  members that aren't live. */
export function auditReachability(input: AuditInput, opts: AuditOptions = {}): AuditResult {
  const idx = index(input);
  const themes = input.themes.filter((t) => (opts.theme ? t.code === opts.theme : t.isPublished));
  const items = [...idx.live.values()].map((i) => ({ id: i.id, name: i.name, isCombineExcluded: i.isCombineExcluded }));
  const recipes = input.recipes
    .filter((r) => idx.live.has(r.itemId))
    .map((r) => ({ r, parts: recipeParts(idx, r) }))
    .filter(({ parts }) => isPlayableRecipe(parts))
    .map(({ r, parts }) => ({ id: r.id, itemId: r.itemId, parts: parts.all }));
  const findings: Finding[] = [];
  const perTheme: Record<string, unknown>[] = [];
  for (const t of themes) {
    const all = input.members.get(t.code) ?? new Set<string>();
    const liveMembers = new Set([...all].filter((id) => idx.live.has(id)));
    const res = validateTheme({ items, recipes, themeMembers: liveMembers });
    perTheme.push({
      theme: t.code,
      published: t.isPublished,
      members: res.memberCount,
      base: res.baseCount,
      buildable: res.buildableCount,
      broken: res.broken.length,
      orphans: res.warnings.length,
      notLive: all.size - liveMembers.size,
    });
    for (const b of res.broken) {
      const r = b.reason;
      findings.push({
        code: r.kind === "unreachable" ? "unbuildable_member" : r.kind === "oversized-ingredient" ? "oversized_ingredient" : "excluded_member",
        severity: r.kind === "excluded-and-member" ? "warning" : "error",
        message:
          r.kind === "unreachable"
            ? `${t.code}: ${b.name} can't be built in the theme`
            : r.kind === "oversized-ingredient"
              ? `${t.code}: ${b.name} has a ${r.parts}-part recipe but other recipes use it, so Combine drops the recipe and deals ${b.name} as a raw tile`
              : `${t.code}: ${b.name} is excluded from Combine but a member`,
        theme: t.code,
        ...withItem(idx, b.itemId),
        ...(r.kind === "unreachable" ? { detail: { missingDeps: r.missingDeps } } : {}),
        ...(r.kind === "oversized-ingredient" ? { detail: { parts: r.parts, maxIngredientParts: MAX_INGREDIENT_PARTS } } : {}),
      });
    }
    for (const w of res.warnings) {
      findings.push({ code: "theme_orphan", severity: "info", message: `${t.code}: ${w.name} is dealt but never used`, theme: t.code, ...withItem(idx, w.itemId) });
    }
    for (const id of all) {
      if (!idx.live.has(id) && idx.item.has(id)) {
        findings.push({ code: "member_not_live", severity: "info", message: `${t.code}: ${idx.item.get(id)!.name} is a member but ${idx.item.get(id)!.status}`, theme: t.code, ...withItem(idx, id) });
      }
    }
  }
  return { findings: sortFindings(findings), summary: { themes: perTheme } };
}

/** Invariant problems (items that don't reach big bang, dead-end raws) and
 *  live items in no theme that aren't excluded. */
export function auditOrphans(input: AuditInput, opts: AuditOptions = {}): AuditResult {
  const idx = index(input);
  const findings: Finding[] = [];
  for (const o of input.invariants.orphans) {
    if (!inTheme(idx, opts, o.id)) continue;
    const it = idx.item.get(o.id);
    findings.push({
      code: "no_path_to_big_bang",
      severity: it?.status === "live" ? "error" : "info",
      message: `Doesn't reach big bang: ${o.name}${it && it.status !== "live" ? ` (${it.status})` : ""}`,
      ...withItem(idx, o.id),
    });
  }
  for (const d of input.invariants.deadEndRaws) {
    if (opts.theme && d.theme !== opts.theme) continue;
    findings.push({
      code: "dead_end_raw",
      severity: "error",
      message: `${d.theme}: ${d.name} is only used by one-ingredient recipes`,
      theme: d.theme,
      ...withItem(idx, d.id),
      detail: { outputs: d.outputs },
    });
  }
  if (!opts.theme) {
    for (const it of idx.live.values()) {
      if (it.isCanary || it.isCombineExcluded) continue;
      if (!idx.themesOf.has(it.id)) {
        findings.push({ code: "no_theme", severity: "info", message: `In no Combine theme: ${it.name}`, ...withItem(idx, it.id) });
      }
    }
  }
  return {
    findings: sortFindings(findings),
    summary: { notReachingBigBang: input.invariants.orphans.length, deadEndRaws: input.invariants.deadEndRaws.length },
  };
}

/** Near-duplicate names and items sharing an identical recipe. A shared
 *  recipe is info only: Combine's outputs picker lets the player choose
 *  which item to make (KB content rules 3.4). */
export function auditDuplicates(input: AuditInput, opts: AuditOptions = {}): AuditResult {
  const idx = index(input);
  const findings: Finding[] = [];
  const byKey = new Map<string, AuditItem[]>();
  for (const it of input.items) {
    if (it.isCanary) continue;
    const key = singular(it.name.toLowerCase().replace(/[^a-z0-9]/g, ""));
    byKey.set(key, [...(byKey.get(key) ?? []), it]);
  }
  for (const [key, list] of byKey) {
    if (list.length < 2 || !list.some((i) => inTheme(idx, opts, i.id))) continue;
    findings.push({
      code: "similar_names",
      severity: "warning",
      message: `Similar names: ${list.map((i) => `${i.name} (${i.status})`).join(", ")}`,
      ...withItem(idx, list[0].id),
      detail: { key, items: list.map(ref) },
    });
  }
  const byRecipe = new Map<string, Set<string>>();
  for (const r of input.recipes) {
    if (!idx.live.has(r.itemId)) continue;
    const parts = recipeParts(idx, r).all;
    if (parts.length < 2) continue;
    const key = [...parts].sort().join("+");
    byRecipe.set(key, new Set([...(byRecipe.get(key) ?? []), r.itemId]));
  }
  for (const [key, ids] of byRecipe) {
    if (ids.size < 2 || ![...ids].some((id) => inTheme(idx, opts, id))) continue;
    const names = key.split("+").map((id) => idx.item.get(id)?.name ?? id);
    const outs = [...ids].map((id) => idx.item.get(id)!);
    findings.push({
      code: "same_recipe",
      severity: "info",
      message: `${names.join(" + ")} makes ${outs.map((o) => o.name).join(" and ")}`,
      ...withItem(idx, outs[0].id),
      detail: { items: outs.map(ref) },
    });
  }
  return { findings: sortFindings(findings), summary: {} };
}

/** A rough singular for duplicate keys: "tomatoes" and "tomato" collide. */
function singular(key: string): string {
  if (key.endsWith("ies") && key.length > 4) return key.slice(0, -3) + "y";
  if (key.endsWith("oes") && key.length > 4) return key.slice(0, -2);
  if (key.endsWith("s") && !key.endsWith("ss") && key.length > 3) return key.slice(0, -1);
  return key;
}

/** Items and kinds with no pictogram, items on their kind's fallback, and
 *  stored markup the sanitiser rejects. */
export function auditPictograms(input: AuditInput, opts: AuditOptions = {}): AuditResult {
  const idx = index(input);
  const findings: Finding[] = [];
  let own = 0;
  let fallback = 0;
  let none = 0;
  for (const it of idx.live.values()) {
    if (it.isCanary || !inTheme(idx, opts, it.id)) continue;
    const kindPicto = input.kinds.get(it.kind) ?? null;
    // Elements show their symbol, never a pictogram (style guide).
    if (!it.pictogram && it.symbol) continue;
    if (it.pictogram) {
      own++;
      const s = sanitisePictogram(it.pictogram);
      if (!s.ok) {
        findings.push({ code: "pictogram_rejected", severity: "error", message: `Pictogram fails the sanitiser: ${it.name}`, ...withItem(idx, it.id), detail: { errors: s.errors } });
      }
    } else if (kindPicto) {
      fallback++;
      findings.push({ code: "kind_fallback", severity: "info", message: `Uses the ${it.kind} fallback: ${it.name}`, ...withItem(idx, it.id), detail: { kind: it.kind } });
    } else {
      none++;
      findings.push({ code: "no_pictogram", severity: "warning", message: `No pictogram, and kind ${it.kind} has none: ${it.name}`, ...withItem(idx, it.id), detail: { kind: it.kind } });
    }
  }
  if (!opts.theme) {
    for (const [code, picto] of input.kinds) {
      if (!picto) {
        findings.push({ code: "kind_without_pictogram", severity: "warning", message: `Kind has no fallback pictogram: ${code}`, detail: { kind: code } });
      } else if (!sanitisePictogram(picto).ok) {
        findings.push({ code: "kind_pictogram_rejected", severity: "error", message: `Kind pictogram fails the sanitiser: ${code}`, detail: { kind: code } });
      }
    }
  }
  return { findings: sortFindings(findings), summary: { own, kindFallback: fallback, none } };
}

/** Canary links and items: how many, and any that could leak into play or
 *  look evidenced. Never meant for public text (KB content rules 6). */
export function auditCanaries(input: AuditInput): AuditResult {
  const idx = index(input);
  const findings: Finding[] = [];
  const canaryLinks = input.links.filter((l) => l.isCanary);
  for (const l of canaryLinks) {
    const src = linkSource(idx, l);
    const base = { linkId: l.id, ...withItem(idx, src) };
    if (l.recipeId) {
      findings.push({ code: "canary_recipe_scoped", severity: "error", message: `Canary is recipe-scoped, so it's a Combine ingredient: ${linkLabel(idx, l)}`, ...base });
    }
    if ((idx.evidenceByLink.get(l.id) ?? []).length) {
      findings.push({ code: "canary_has_evidence", severity: "error", message: `Canary has evidence: ${linkLabel(idx, l)}`, ...base });
    }
    if (!isLiveLink(idx, l)) {
      findings.push({ code: "canary_endpoint_not_live", severity: "warning", message: `Canary end isn't live, so it's inert: ${linkLabel(idx, l)}`, ...base });
    }
  }
  const canaryItems = input.items.filter((i) => i.isCanary);
  return {
    findings: sortFindings(findings),
    summary: { canaryLinks: canaryLinks.length, canaryItems: canaryItems.length, linkIds: canaryLinks.map((l) => l.id) },
  };
}

/** Recipe sizes Combine can't play or plays only as endgame tiles
 *  (T-0736), collapsed self-refs, empty recipes, and links on the wrong
 *  side of the recipe/item split. Over 7 parts a recipe plays only when
 *  its output is an end product; whether it is one is judged against the
 *  live recipes in scope (the theme's when one is given), as the bundle
 *  judges it against the theme's. */
export function auditRecipeShape(input: AuditInput, opts: AuditOptions = {}): AuditResult {
  const idx = index(input);
  const findings: Finding[] = [];
  const usedAsPart = new Map<string, string>();
  for (const r of input.recipes) {
    if (!idx.live.has(r.itemId) || !inTheme(idx, opts, r.itemId)) continue;
    for (const p of recipeParts(idx, r).all) if (!usedAsPart.has(p)) usedAsPart.set(p, r.itemId);
  }
  for (const r of input.recipes) {
    if (!idx.live.has(r.itemId) || !inTheme(idx, opts, r.itemId)) continue;
    const parts = recipeParts(idx, r);
    const base = { recipeId: r.id, ...withItem(idx, r.itemId) };
    const name = idx.item.get(r.itemId)?.name;
    const user = usedAsPart.get(r.itemId);
    if (parts.all.length > BOARD_CELLS) {
      findings.push({ code: "too_many_parts", severity: "warning", message: `${parts.all.length} parts, more than the board's ${BOARD_CELLS} cells, dropped from Combine: ${name}`, ...base });
    } else if (isEndgameSize(parts.all.length) && user) {
      findings.push({
        code: "oversized_ingredient",
        severity: "error",
        message: `${parts.all.length} parts, but ${idx.item.get(user)?.name ?? "another recipe"} uses ${name}, so Combine drops this recipe (ingredients max ${MAX_INGREDIENT_PARTS}): ${name}`,
        ...base,
      });
    } else if (isEndgameSize(parts.all.length)) {
      findings.push({ code: "endgame_recipe", severity: "info", message: `${parts.all.length} parts, plays as an endgame tile (nothing uses ${name}): ${name}`, ...base });
    } else if (parts.all.length === 0) {
      findings.push({ code: "empty_recipe", severity: "warning", message: `Recipe has no parts: ${idx.item.get(r.itemId)?.name}`, ...base });
    } else if (parts.hadSelfRef) {
      findings.push({
        code: "self_reference",
        severity: isPlayableRecipe(parts) ? "info" : "warning",
        message: `Recipe lists its own output${isPlayableRecipe(parts) ? "" : ", collapsed and dropped from Combine"}: ${idx.item.get(r.itemId)?.name}`,
        ...base,
      });
    }
    for (const l of idx.linksByRecipe.get(r.id) ?? []) {
      if (l.type === "s") {
        findings.push({ code: "recipe_scoped_s", severity: "warning", message: `Recipe-scoped s link: ${linkLabel(idx, l)}`, linkId: l.id, ...withItem(idx, r.itemId) });
      }
    }
  }
  for (const l of input.links) {
    if (l.recipeId || l.isCanary || !l.itemId || !idx.live.has(l.itemId) || !inTheme(idx, opts, l.itemId)) continue;
    if (l.type === "f" || l.type === "w" || l.type === "e") {
      findings.push({ code: "item_level_fwe", severity: "warning", message: `Item-level ${l.type} link (Combine ignores it): ${linkLabel(idx, l)}`, linkId: l.id, ...withItem(idx, l.itemId) });
    }
  }
  return { findings: sortFindings(findings), summary: {} };
}

/** Items whose id isn't the UUIDv5 of their slug. */
export function auditIds(input: AuditInput, opts: AuditOptions = {}): AuditResult {
  const idx = index(input);
  const findings: Finding[] = [];
  for (const it of input.items) {
    if (!inTheme(idx, opts, it.id)) continue;
    if (it.id !== input.idForSlug(it.slug)) {
      findings.push({ code: "non_v5_id", severity: "warning", message: `Id isn't the slug's UUIDv5: ${it.name} (${it.status})`, ...withItem(idx, it.id), detail: { expected: input.idForSlug(it.slug) } });
    }
  }
  return { findings: sortFindings(findings), summary: {} };
}

/** Facts against their recipes (T-0788): missing, never stamped, and
 *  stale (the recipes changed since the fact was written). */
export function auditFacts(input: AuditInput, opts: AuditOptions = {}): AuditResult {
  const idx = index(input);
  const recipeOf = new Map(input.recipes.map((r) => [r.id, r.itemId]));
  const linksOf = new Map<string, FactLink[]>();
  for (const l of input.links) {
    const owner = l.recipeId ? recipeOf.get(l.recipeId) : l.itemId;
    if (!owner) continue;
    linksOf.set(owner, [...(linksOf.get(owner) ?? []), { recipeId: l.recipeId, type: l.type, targetItemId: l.targetItemId, isCanary: l.isCanary }]);
  }
  const findings: Finding[] = [];
  let current = 0;
  for (const it of idx.live.values()) {
    if (it.isCanary || !inTheme(idx, opts, it.id)) continue;
    if (!it.fact?.trim()) {
      findings.push({ code: "fact_missing", severity: "warning", message: `No fact: ${it.name}`, ...withItem(idx, it.id) });
    } else if (!it.factRecipeKey) {
      findings.push({ code: "fact_unstamped", severity: "info", message: `Fact never written against its recipes: ${it.name}`, ...withItem(idx, it.id) });
    } else if (factRecipeKey(linksOf.get(it.id) ?? []) !== it.factRecipeKey) {
      findings.push({ code: "fact_stale", severity: "warning", message: `Recipes changed since the fact was written: ${it.name}`, ...withItem(idx, it.id), detail: { fact: it.fact } });
    } else {
      current++;
    }
  }
  return { findings: sortFindings(findings), summary: { current } };
}

/** Kinds and sub-kinds (T-0802, content rules 2.2): kinds with no
 *  description, items whose kind is a sub-kind or whose sub-kind belongs to
 *  another kind, and live items of a kind that has sub-kinds but none set. */
export function auditKinds(input: AuditInput, opts: AuditOptions = {}): AuditResult {
  const idx = index(input);
  const rows = input.kindRows ?? [];
  const byCode = new Map(rows.map((k) => [k.code, k]));
  const withSubs = new Set(rows.flatMap((k) => (k.parent ? [k.parent] : [])));
  const findings: Finding[] = [];
  if (!opts.theme) {
    for (const k of rows) {
      if (!k.description?.trim()) {
        findings.push({
          code: "kind_undescribed",
          severity: "warning",
          message: `${k.parent ? "Sub-kind" : "Kind"} with no description: ${k.label} (${k.code})`,
          detail: { kind: k.code, parent: k.parent },
        });
      }
    }
  }
  const unset = new Map<string, number>();
  const bySub = new Map<string, number>();
  for (const it of input.items) {
    if (it.isCanary || it.status === "draft" || !inTheme(idx, opts, it.id)) continue;
    const kind = byCode.get(it.kind);
    if (kind?.parent) {
      findings.push({ code: "kind_is_subkind", severity: "error", message: `${it.name}'s kind is a sub-kind (${it.kind} of ${kind.parent})`, ...withItem(idx, it.id) });
      continue;
    }
    if (it.subkind) {
      bySub.set(it.subkind, (bySub.get(it.subkind) ?? 0) + 1);
      const sub = byCode.get(it.subkind);
      if (sub?.parent !== it.kind) {
        findings.push({
          code: "subkind_mismatch",
          severity: "error",
          message: `${it.name} is ${it.kind}, but its sub-kind ${it.subkind} is ${sub?.parent ? `under ${sub.parent}` : "not a sub-kind"}`,
          ...withItem(idx, it.id),
        });
      }
    } else if (withSubs.has(it.kind) && it.status === "live") {
      unset.set(it.kind, (unset.get(it.kind) ?? 0) + 1);
      findings.push({ code: "no_subkind", severity: "info", message: `No sub-kind yet: ${it.name} (${it.kind})`, ...withItem(idx, it.id), detail: { kind: it.kind } });
    }
  }
  return {
    findings: sortFindings(findings),
    summary: { noSubkindByKind: Object.fromEntries(unset), itemsBySubkind: Object.fromEntries(bySub) },
  };
}

export function runAudit(name: AuditName, input: AuditInput, opts: AuditOptions = {}): AuditResult {
  switch (name) {
    case "evidence":
      return auditEvidence(input, opts);
    case "confidence":
      return auditConfidence(input, opts);
    case "promotions":
      return auditPromotions(input, opts);
    case "reachability":
      return auditReachability(input, opts);
    case "orphans":
      return auditOrphans(input, opts);
    case "duplicates":
      return auditDuplicates(input, opts);
    case "pictograms":
      return auditPictograms(input, opts);
    case "canaries":
      return auditCanaries(input);
    case "recipe-shape":
      return auditRecipeShape(input, opts);
    case "ids":
      return auditIds(input, opts);
    case "facts":
      return auditFacts(input, opts);
    case "kinds":
      return auditKinds(input, opts);
  }
}
