/**
 * The play-impact report (T-0695, KB playbook 5.7, gap G5): what approving a
 * set of class L and C proposals would do to play, measured by applying them
 * inside a transaction, reading the graph through it before and after, and
 * rolling back (the engine does the applying; this module measures).
 *
 * Blocking results disable approval: a new invariant problem, a published
 * theme member made unbuildable, a Combine daily or Daily link that players
 * may have open broken, archiving an item players have found (decision 6 in
 * the playbook is open; until the owner decides, it blocks). Warnings need
 * the admin's tick: runs that would end, completion drops, scheduled days
 * broken, a difficulty re-measure, par changes, evidence deleted with a link.
 *
 * Runs end only in themes whose playable bundle changes (recipes, base
 * ingredients, ages, and item tier and kind, never names, text or
 * pictograms) or whose membership changes: a C op that changes nothing
 * Combine plays ends no run.
 */

import { createHash } from "node:crypto";
import { and, count, eq, gte, inArray, sql } from "drizzle-orm";
import { schema } from "@/db/client";
import { buildThemeBundle } from "@/combine/data";
import { loadAllSeasons } from "@/combine/season";
import { getActiveDaily } from "@/combine/daily-config-db";
import { chainKey, difficultyKey, reachableSet } from "@/combine/manifest-solver";
import type { ThemeBundle } from "@/combine/types";
import type { DailyPayload } from "@/combine/daily-schedule";
import { countUsersAffectedByItemRemoval, countUsersCompletedAtVersion } from "@/combine/completion-impact";
import { earliestOpenDay, isOpenDay } from "@made-of/core/combine/daily-window";
import { isCleanAudit, newProblems } from "@/data/invariants";
import { loadRowsFromDb } from "@/graph/load";
import { buildSnapshot, type Snapshot } from "@/graph/snapshot";
import { bfsOpen, buildClosedSet } from "@/graph/link";
import { auditReachability, type AuditInput } from "@/lib/kb-audit/audits";
import { loadAuditInput } from "@/lib/kb-audit/load";
import type { Exec } from "@/lib/kb-evidence";
import { itemIdForSlug } from "@/data/rows";

/** A recipe's part items, sorted and joined: the same key for the same
 *  ingredients whatever their link types. */
const partsSig = (parts: unknown) =>
  [...new Set(((parts as Array<{ item: string }> | undefined) ?? []).map((x) => x.item))].sort().join("+");

export interface ImpactFinding {
  code: string;
  message: string;
  theme?: string;
  day?: string;
}

export interface ThemeImpact {
  theme: string;
  label: string;
  published: boolean;
  /** The playable bundle or membership changed: its runs end. */
  changed: boolean;
  members: { before: number; after: number };
  recipes: { before: number; after: number; added: string[]; removed: string[] };
  promotes: { before: number; after: number };
  base: { added: string[]; removed: string[] };
  ages: { before: number; after: number };
  /** Items whose age band moved, biggest moves first (U9). */
  ageMoves: Array<{ item: string; before: number | null; after: number | null }>;
  /** Members that could be built before and can't after. */
  unbuildable: string[];
}

export interface ImpactReport {
  /** Changes when any blocking or warning result changes; approval names
   *  the key the admin saw. */
  key: string;
  blocking: ImpactFinding[];
  warnings: ImpactFinding[];
  notes: string[];
  invariants: { orphans: string[]; deadEndRaws: string[] };
  themes: ThemeImpact[];
  /** Items used as a part in more recipes than before (U13). */
  partners: Array<{ theme: string; item: string; before: number; after: number }>;
  /** Added recipes with the same ingredients as another item's recipe,
   *  live (batchId null) or proposed in another open batch (U8). */
  shared: Array<{ item: string; with: string; parts: string[]; batchId: string | null }>;
  runs: Array<{ theme: string; mode: string; count: number }>;
  /** Active runs in every theme, for the window advice. */
  activeRuns: number;
  completion: Array<{ theme: string; completedUsers: number; discoveryUsers: number }>;
  combineDaily: null | {
    theme: string;
    difficultyChanged: boolean;
    itemsToRemeasure: number;
    days: Array<{ day: string; open: boolean; unreachable: string[] }>;
  };
  dailyLink: Array<{ day: string; open: boolean; start: string; goal: string; storedPar: number; parBefore: number | null; parAfter: number | null }>;
}

/** The graph as play reads it, through `db`. */
export interface GraphState {
  input: AuditInput;
  snap: Snapshot;
  closed: Set<string>;
}

export async function measureGraph(db: Exec): Promise<GraphState> {
  const [input, rows] = await Promise.all([loadAuditInput(db), loadRowsFromDb({ liveOnly: true, executor: db })]);
  const snap = buildSnapshot(rows);
  return { input, snap, closed: buildClosedSet(snap) };
}

type Applied = { op: string; target: string; payload: Record<string, unknown> };

/** What has to be read before anything is applied: player counts tied to
 *  the current state, and evidence a link removal would take with it. */
export interface PreApply {
  completion: Array<{ theme: string; completedUsers: number; discoveryUsers: number }>;
  archivedFound: Array<{ id: string; users: number }>;
  evidenceLost: number;
}

export async function measurePreApply(db: Exec, proposals: Applied[]): Promise<PreApply> {
  const completion: PreApply["completion"] = [];
  const themes = new Map<string, Set<string>>();
  for (const p of proposals.filter((x) => x.op === "theme.members")) {
    const set = themes.get(p.target) ?? new Set<string>();
    for (const id of (p.payload.remove as string[] | undefined) ?? []) set.add(id);
    themes.set(p.target, set);
  }
  for (const [code, removed] of themes) {
    const [t] = await db
      .select({ version: schema.combineThemes.collectionVersion })
      .from(schema.combineThemes)
      .where(eq(schema.combineThemes.code, code))
      .limit(1);
    if (!t) continue;
    completion.push({
      theme: code,
      completedUsers: await countUsersCompletedAtVersion(db, code, t.version),
      discoveryUsers: removed.size ? await countUsersAffectedByItemRemoval(db, [...removed]) : 0,
    });
  }

  const archived = proposals.filter((p) => p.op === "item.archive").map((p) => p.target);
  const archivedFound: PreApply["archivedFound"] = [];
  if (archived.length) {
    const rows = await db
      .select({ id: schema.combineDiscoveries.itemId, users: sql<number>`count(distinct ${schema.combineDiscoveries.userId})::int` })
      .from(schema.combineDiscoveries)
      .where(inArray(schema.combineDiscoveries.itemId, archived))
      .groupBy(schema.combineDiscoveries.itemId);
    for (const r of rows) if (r.users > 0) archivedFound.push(r);
  }

  const removedLinks = proposals.filter((p) => p.op === "link.remove").map((p) => p.target);
  let evidenceLost = 0;
  if (removedLinks.length) {
    const [row] = await db
      .select({ n: count() })
      .from(schema.linkEvidence)
      .where(inArray(schema.linkEvidence.linkId, removedLinks));
    evidenceLost = row?.n ?? 0;
  }
  return { completion, archivedFound, evidenceLost };
}

/* ------------------------------------------------------------------ */

/** What Combine plays from a bundle, without names, text or pictograms. */
function playSignature(b: ThemeBundle): string {
  const recipes = b.recipes
    .map((r) => `${r.out}<${[...r.all].sort().join(",")}|w:${[...r.with].sort().join(",")}|${r.lvl}|${r.band}`)
    .sort();
  const items = [...b.items.values()].map((i) => `${i.id}:${i.tier}:${i.kind}`).sort();
  return [recipes.join(";"), [...b.base].sort().join(","), String(b.theme.ages.length), items.join(",")].join("\n");
}

const recipeKey = (r: { out: string; all: string[] }) => `${r.out}<${[...r.all].sort().join("+")}`;

function brokenMembers(input: AuditInput, theme: string): Set<string> {
  return new Set(
    auditReachability(input, { theme })
      .findings.filter((f) => f.code === "unbuildable_member" && f.item)
      .map((f) => f.item!.id),
  );
}

const LIST_CAP = 25;

/** An item is a universal key once it is a part of this share of a theme's
 *  recipes (and at least UNIVERSAL_MIN of them): content rules 3.4, U13. */
const UNIVERSAL_SHARE = 0.03;
const UNIVERSAL_MIN = 25;
export const universalKeyThreshold = (recipes: number) => Math.max(UNIVERSAL_MIN, Math.ceil(recipes * UNIVERSAL_SHARE));

/** How many recipes use each item as a part. */
function partUses(b: ThemeBundle): Map<string, number> {
  const uses = new Map<string, number>();
  for (const r of b.recipes) for (const x of new Set(r.all)) uses.set(x, (uses.get(x) ?? 0) + 1);
  return uses;
}

/** Each output's earliest age band. */
function bands(b: ThemeBundle): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of b.recipes) out.set(r.out, Math.min(out.get(r.out) ?? Infinity, r.band));
  return out;
}

/** Proposals in other open batches, for cross-batch checks (U8). */
export interface OtherOpen {
  batchId: string;
  op: string;
  target: string;
  payload: Record<string, unknown>;
}
const cap = (xs: string[]) => (xs.length > LIST_CAP ? [...xs.slice(0, LIST_CAP), `and ${xs.length - LIST_CAP} more`] : xs);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export async function buildImpactReport(
  db: Exec,
  before: GraphState,
  after: GraphState,
  applied: Applied[],
  pre: PreApply,
  opts: { otherOpen?: OtherOpen[]; factsStale?: string[] } = {},
): Promise<ImpactReport> {
  const blocking: ImpactFinding[] = [];
  const warnings: ImpactFinding[] = [];

  // Facts written against recipes this changes (T-0788).
  if (opts.factsStale?.length) {
    const names = opts.factsStale.slice(0, LIST_CAP);
    const more = opts.factsStale.length - names.length;
    warnings.push({
      code: "fact_stale",
      message: `${plural(opts.factsStale.length, "fact was", "facts were")} written against recipes this changes: ${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}. Rewrite them (kb_propose_item_text) so they name what the item is made of now`,
    });
  }
  const notes: string[] = [];
  const names = new Map<string, string>();
  for (const i of [...before.input.items, ...after.input.items]) names.set(i.id, i.name);
  const nameOf = (id: string) => names.get(id) ?? before.snap.nodes.get(id)?.name ?? after.snap.nodes.get(id)?.name ?? id;

  // Invariants: only what this change introduces.
  const introduced = newProblems(before.input.invariants, after.input.invariants);
  if (!isCleanAudit(introduced)) {
    for (const o of introduced.orphans) blocking.push({ code: "orphan", message: `${o.name} would no longer trace back to the big bang` });
    for (const d of introduced.deadEndRaws) {
      blocking.push({ code: "dead_end_raw", theme: d.theme, message: `${d.name} would be a raw ingredient nothing uses in ${d.theme}` });
    }
  }

  // Themes.
  const seasons = await loadAllSeasons();
  const membershipThemes = new Set(applied.filter((p) => p.op === "theme.members").map((p) => p.target));
  const reorderedItems = new Set(applied.filter((p) => p.op === "recipe.reorder").map((p) => p.target));
  const themes: ThemeImpact[] = [];
  const partners: ImpactReport["partners"] = [];
  for (const t of after.input.themes) {
    const season = seasons[t.code] ?? 0;
    const b0 = buildThemeBundle(before.snap, t.code, season, "endless");
    const b1 = buildThemeBundle(after.snap, t.code, season, "endless");
    const m0 = before.input.members.get(t.code) ?? new Set<string>();
    const m1 = after.input.members.get(t.code) ?? new Set<string>();
    const membersChanged = m0.size !== m1.size || [...m1].some((id) => !m0.has(id)) || membershipThemes.has(t.code);
    // A reorder can change which recipe an item shows first; end runs in its
    // themes like the recipe routes do, without trying to prove otherwise.
    const reordered = [...reorderedItems].some((id) => m1.has(id));
    const changed = membersChanged || reordered || playSignature(b0) !== playSignature(b1);
    if (!changed) continue;

    const k0 = new Map(b0.recipes.map((r) => [recipeKey(r), r]));
    const k1 = new Map(b1.recipes.map((r) => [recipeKey(r), r]));
    const show = (b: ThemeBundle, r: { out: string; all: string[] }) =>
      `${b.items.get(r.out)?.name ?? nameOf(r.out)} ← ${r.all.map((x) => b.items.get(x)?.name ?? nameOf(x)).join(" + ")}`;
    const added = [...k1.keys()].filter((k) => !k0.has(k)).map((k) => show(b1, k1.get(k)!));
    const removed = [...k0.keys()].filter((k) => !k1.has(k)).map((k) => show(b0, k0.get(k)!));
    const base0 = new Set(b0.base);
    const base1 = new Set(b1.base);
    const broken0 = brokenMembers(before.input, t.code);
    const broken1 = brokenMembers(after.input, t.code);
    const unbuildable = [...broken1].filter((id) => !broken0.has(id)).map(nameOf);
    const band0 = bands(b0);
    const band1 = bands(b1);
    const ageMoves = [...new Set([...band0.keys(), ...band1.keys()])]
      .map((id) => ({ id, before: band0.get(id) ?? null, after: band1.get(id) ?? null }))
      .filter((m) => m.before !== m.after && m.before !== null && m.after !== null)
      .sort((a, b) => Math.abs(b.after! - b.before!) - Math.abs(a.after! - a.before!) || nameOf(a.id).localeCompare(nameOf(b.id)))
      .slice(0, LIST_CAP)
      .map((m) => ({ item: nameOf(m.id), before: m.before, after: m.after }));
    if (b0.theme.ages.length !== b1.theme.ages.length) {
      const moved = ageMoves.slice(0, 6).map((m) => `${m.item} ${m.before}→${m.after}`).join(", ");
      notes.push(`${t.label}: ${b0.theme.ages.length} ages become ${b1.theme.ages.length}.${moved ? ` Biggest age moves: ${moved}.` : ""}`);
    }
    const uses0 = partUses(b0);
    const uses1 = partUses(b1);
    const limit = universalKeyThreshold(b1.recipes.length);
    const grew = [...uses1]
      .filter(([id, n]) => n > (uses0.get(id) ?? 0))
      .sort((a, b) => b[1] - a[1])
      .map(([id, n]) => ({ theme: t.code, item: nameOf(id), before: uses0.get(id) ?? 0, after: n }));
    partners.push(...grew.slice(0, 15));
    const keys = grew.filter((g) => g.after >= limit);
    if (keys.length) {
      warnings.push({
        code: "universal_key",
        theme: t.code,
        message: `${t.label}: ${keys
          .slice(0, 8)
          .map((k) => `${k.item} goes into ${k.after} recipes (was ${k.before})`)
          .join("; ")}. At ${limit} or more an item opens too much of the board; use the specific tool or partner the source names (content rules 3.4)`,
      });
    }
    themes.push({
      theme: t.code,
      label: t.label,
      published: t.isPublished,
      changed,
      members: { before: m0.size, after: m1.size },
      recipes: { before: b0.recipes.length, after: b1.recipes.length, added: cap(added), removed: cap(removed) },
      promotes: {
        before: b0.recipes.filter((r) => r.all.length === 1).length,
        after: b1.recipes.filter((r) => r.all.length === 1).length,
      },
      base: {
        added: cap([...base1].filter((x) => !base0.has(x)).map(nameOf)),
        removed: cap([...base0].filter((x) => !base1.has(x)).map(nameOf)),
      },
      ages: { before: b0.theme.ages.length, after: b1.theme.ages.length },
      ageMoves,
      unbuildable: cap(unbuildable),
    });
    if (unbuildable.length) {
      const f = {
        code: "unbuildable_member",
        theme: t.code,
        message: `${t.label}: ${plural(unbuildable.length, "member")} could no longer be built (${unbuildable.slice(0, 8).join(", ")}${unbuildable.length > 8 ? ", …" : ""})`,
      };
      (t.isPublished ? blocking : warnings).push(f);
    }
  }

  // Runs that would end, by theme and mode (counts only). Since T-0767 a
  // run is pinned to the bundle it started on and plays it out, so only
  // runs started before pinning (no bundle key) end on a content change.
  const ending = themes.filter((t) => t.changed).map((t) => t.theme);
  const runRows = await db
    .select({
      theme: schema.combineRuns.theme,
      mode: schema.combineRuns.mode,
      pinned: sql<boolean>`${schema.combineRuns.bundleKey} is not null`,
      n: sql<number>`count(*)::int`,
    })
    .from(schema.combineRuns)
    .where(eq(schema.combineRuns.status, "active"))
    .groupBy(schema.combineRuns.theme, schema.combineRuns.mode, sql`${schema.combineRuns.bundleKey} is not null`);
  const runs = runRows
    .filter((r) => ending.includes(r.theme) && !r.pinned)
    .map((r) => ({ theme: r.theme, mode: r.mode, count: r.n }));
  const activeRuns = runRows.reduce((s, r) => s + r.n, 0);
  const endingCount = runs.reduce((s, r) => s + r.count, 0);
  const keepCount = runRows.filter((r) => ending.includes(r.theme) && r.pinned).reduce((s, r) => s + r.n, 0);
  if (endingCount) {
    warnings.push({
      code: "runs_end",
      message: `${plural(endingCount, "active run")} in ${ending.join(", ")} would end, banked first (started before runs were pinned to their content)`,
    });
  }
  if (keepCount) {
    notes.push(`${plural(keepCount, "active run")} in ${ending.join(", ")} keep playing on the content they started on; new runs get this change.`);
  }

  // Completion (T-0222 counts).
  for (const c of pre.completion) {
    if (c.completedUsers) {
      warnings.push({ code: "completion_drop", theme: c.theme, message: `${plural(c.completedUsers, "player")} would drop below 100% on ${c.theme}` });
    }
    if (c.discoveryUsers) {
      warnings.push({
        code: "discoveries_removed",
        theme: c.theme,
        message: `${plural(c.discoveryUsers, "player has", "players have")} found items removed from ${c.theme}`,
      });
    }
  }
  // Owner decision 6 (13 Dec 2026): allowed with confirmation. Their
  // discovery rows stay; collections show the item as historic (T-0718).
  for (const a of pre.archivedFound) {
    warnings.push({
      code: "archive_found_item",
      message: `${plural(a.users, "player has", "players have")} found ${nameOf(a.id)}; archiving keeps it in their collection as historic, but it leaves play and the item pages`,
    });
  }
  if (pre.evidenceLost) {
    warnings.push({ code: "evidence_deleted", message: `${plural(pre.evidenceLost, "evidence entry", "evidence entries")} would be deleted with the removed links` });
  }

  // Combine daily: open and scheduled days of the active theme.
  let combineDaily: ImpactReport["combineDaily"] = null;
  const active = await getActiveDaily();
  if (active) {
    const season = seasons[active.themeCode] ?? 0;
    const cache = new Map<string, [ThemeBundle, ThemeBundle]>();
    const bundles = (config: DailyPayload["config"] | null) => {
      const k = JSON.stringify(config ?? null);
      if (!cache.has(k)) {
        cache.set(k, [
          buildThemeBundle(before.snap, active.themeCode, season, "daily", config),
          buildThemeBundle(after.snap, active.themeCode, season, "daily", config),
        ]);
      }
      return cache.get(k)!;
    };
    const rows = await db
      .select({ day: schema.combineDailies.day, payload: schema.combineDailies.payload })
      .from(schema.combineDailies)
      .where(and(eq(schema.combineDailies.themeCode, active.themeCode), gte(schema.combineDailies.day, earliestOpenDay())));
    const days: NonNullable<ImpactReport["combineDaily"]>["days"] = [];
    for (const r of rows.sort((a, b) => a.day.localeCompare(b.day))) {
      const payload = r.payload as DailyPayload;
      const [d0, d1] = bundles(payload.config);
      const ok0 = reachableSet(d0);
      const ok1 = reachableSet(d1);
      const can = (b: ThemeBundle, ok: Set<string>, id: string) => b.items.has(id) && ok.has(id);
      const lost = [...(payload.manifest ?? []), ...(payload.bonus ?? [])].filter((id) => can(d0, ok0, id) && !can(d1, ok1, id));
      if (!lost.length) continue;
      const open = isOpenDay(r.day);
      days.push({ day: r.day, open, unreachable: lost.map(nameOf) });
      const f = { code: open ? "combine_daily_broken" : "combine_daily_future", day: r.day, theme: active.themeCode, message: `Combine daily ${r.day}: ${lost.map(nameOf).join(", ")} could no longer be made` };
      if (open) blocking.push(f);
      else warnings.push({ ...f, message: `${f.message}; Regenerate it on /admin/combine/daily after applying` });
    }
    const [a0, a1] = bundles(active.config);
    const difficultyChanged = difficultyKey(a0, active.themeCode) !== difficultyKey(a1, active.themeCode);
    let itemsToRemeasure = 0;
    if (difficultyChanged) {
      for (const id of a1.outputs) if (!a0.outputs.has(id) || chainKey(a0, id) !== chainKey(a1, id)) itemsToRemeasure++;
      warnings.push({
        code: "difficulty_remeasure",
        theme: active.themeCode,
        message: `The ${active.themeCode} daily's difficulty needs re-measuring for ${plural(itemsToRemeasure, "item")}; the next schedule build does it (nightly, or Regenerate on /admin/combine/daily)`,
      });
    }
    combineDaily = { theme: active.themeCode, difficultyChanged, itemsToRemeasure, days };
  }

  // Daily link: stored days that players may have open, and future ones.
  const linkRows = await db
    .select()
    .from(schema.dailyPuzzles)
    .where(gte(schema.dailyPuzzles.date, earliestOpenDay()));
  const dailyLink: ImpactReport["dailyLink"] = [];
  for (const r of linkRows.sort((a, b) => a.date.localeCompare(b.date))) {
    const par = (s: GraphState) =>
      s.snap.nodes.has(r.startItemId) && s.snap.nodes.has(r.goalItemId) ? bfsOpen(s.snap, r.startItemId, s.closed).get(r.goalItemId) ?? null : null;
    const p0 = par(before);
    const p1 = par(after);
    if (p0 === p1) continue;
    const open = isOpenDay(r.date);
    const start = nameOf(r.startItemId);
    const goal = nameOf(r.goalItemId);
    dailyLink.push({ day: r.date, open, start, goal, storedPar: r.par, parBefore: p0, parAfter: p1 });
    if (p0 != null && p1 == null) {
      const f = { code: open ? "link_daily_broken" : "link_daily_future", day: r.date, message: `Daily link ${r.date} (${start} to ${goal}) would have no route` };
      (open ? blocking : warnings).push(f);
    } else {
      warnings.push({
        code: "link_par_change",
        day: r.date,
        message: `Daily link ${r.date} (${start} to ${goal}): the shortest route goes from ${p0 ?? "none"} to ${p1} moves (stored par ${r.par})`,
      });
    }
  }

  // Shared recipes (U8): an added recipe with the same ingredients as
  // another item's recipe. Allowed (the player picks), but shown.
  const shared: ImpactReport["shared"] = [];
  const addedRecipes = applied
    .filter((p) => p.op === "recipe.add")
    .map((p) => ({ item: p.target, sig: partsSig(p.payload.parts) }));
  if (addedRecipes.length) {
    const sigs = new Set(addedRecipes.map((r) => r.sig));
    const live = await db
      .select({
        item: schema.recipes.itemId,
        parts: sql<string[]>`array_agg(${schema.links.targetItemId} order by ${schema.links.targetItemId})`,
      })
      .from(schema.recipes)
      .innerJoin(schema.links, eq(schema.links.recipeId, schema.recipes.id))
      .groupBy(schema.recipes.id, schema.recipes.itemId);
    const proposedNames = new Map<string, string>();
    for (const o of opts.otherOpen ?? []) {
      if (o.op === "item.add") proposedNames.set(itemIdForSlug(o.target), String(o.payload.name ?? o.target));
    }
    const seen = new Set<string>();
    for (const a of addedRecipes) {
      const add = (withId: string, batchId: string | null) => {
        const k = `${a.item}|${withId}|${batchId ?? ""}`;
        if (withId === a.item || seen.has(k)) return;
        seen.add(k);
        shared.push({
          item: nameOf(a.item),
          with: proposedNames.get(withId) ?? nameOf(withId),
          parts: a.sig.split("+").map(nameOf),
          batchId,
        });
      };
      for (const r of live) if (sigs.has(a.sig) && [...r.parts].sort().join("+") === a.sig) add(r.item, null);
      for (const o of opts.otherOpen ?? []) {
        if (o.op === "recipe.add" && partsSig(o.payload.parts) === a.sig) add(o.target, o.batchId);
      }
    }
    for (const x of shared.filter((x) => x.batchId)) {
      notes.push(`${x.item} and ${x.with} (batch ${x.batchId}) would share a recipe (${x.parts.join(" + ")}); the player picks which to make.`);
    }
  }

  // Outside the app: names and pictograms in share text and OG images.
  const published = applied.filter((p) => p.op === "item.publish").map((p) => nameOf(p.target));
  if (published.length) notes.push(`Newly published: ${published.join(", ")}. Check their share and OG previews on /admin/share.`);
  if (activeRuns && endingCount) {
    notes.push(`${plural(activeRuns, "run is", "runs are")} active now. Approve Combine changes when few runs are active, and not in the hour before midnight.`);
  }

  const key = createHash("sha256")
    .update(JSON.stringify([blocking, warnings].map((xs) => xs.map((f) => `${f.code}|${f.message}`))))
    .digest("hex")
    .slice(0, 16);
  return {
    key,
    blocking,
    warnings,
    notes,
    invariants: {
      orphans: introduced.orphans.map((o) => o.name),
      deadEndRaws: introduced.deadEndRaws.map((d) => `${d.theme}: ${d.name}`),
    },
    themes,
    partners,
    shared: shared.slice(0, LIST_CAP * 2),
    runs,
    activeRuns,
    completion: pre.completion,
    combineDaily,
    dailyLink,
  };
}
