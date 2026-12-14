/**
 * Play-affecting proposals and the impact report (T-0695, KB playbook 5.7).
 * A promote turned into a real recipe ends runs only in its themes; an
 * item-level link ends none; a new item, its recipe and its publishing go in
 * one batch; removing a theme member shows the player counts; breaking
 * today's Combine daily or Daily link blocks approval; canaries stay with
 * the owner.
 */

import { randomUUID } from "node:crypto";
import { and, eq, inArray, like, ne, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/db/client";
import { itemIdForSlug } from "@/data/rows";
import { buildThemeBundle } from "@/combine/data";
import { loadRowsFromDb } from "@/graph/load";
import { ancestors, buildSnapshot } from "@/graph/snapshot";
import { KbApproveResponse, KbImpactResponse, KbProposalResponse } from "@made-of/contract/admin-kb";
import { cleanup, user, type Client } from "./harness";
import { makeAdmin } from "./db";

const MCP = { "x-made-of-client": "kb-mcp" };
const tag = randomUUID().slice(0, 8);
const THEME = "everything";

let admin: Client;
let player: Client;
let source: string;
const batchIds: string[] = [];
const runIds: string[] = [];
const newItemSlug = `kb-impact-${tag}`;

type Proposal = ReturnType<typeof KbProposalResponse.parse>["proposal"];

async function batch(title: string): Promise<string> {
  const res = await admin.req("POST", "/api/admin/kb/batches", {
    body: { title: `${title} ${tag}`, taskId: "T-0695", summary: "contract test" },
    headers: MCP,
  });
  expect(res.status, res.text).toBe(201);
  const id = (res.json as { batch: { id: string } }).batch.id;
  batchIds.push(id);
  return id;
}

async function file(batchId: string, body: Record<string, unknown>, status = 201) {
  const res = await admin.req("POST", `/api/admin/kb/batches/${batchId}/proposals`, {
    body: { rationale: "Contract test of play-affecting proposals.", sources: [source], ...body },
    headers: MCP,
  });
  expect(res.status, res.text).toBe(status);
  return res;
}
const proposalOf = (res: { json: unknown }): Proposal => KbProposalResponse.parse(res.json).proposal;

async function impact(batchId: string) {
  const res = await admin.get(`/api/admin/kb/batches/${batchId}/impact`);
  expect(res.status, res.text).toBe(200);
  return KbImpactResponse.parse(res.json);
}

async function approve(batchId: string, picks: Proposal[], impactKey?: string) {
  return admin.post(`/api/admin/kb/batches/${batchId}/approve`, {
    proposals: picks.map((p) => ({ id: p.id, revision: p.revision })),
    impactKey,
  });
}

async function startRun(as: Client = player): Promise<string> {
  const res = await as.post("/api/combine/runs/start", { mode: "endless", theme: THEME });
  expect(res.status, res.text).toBe(200);
  const id = (res.json as { runId: string }).runId;
  runIds.push(id);
  return id;
}

async function runStatus(id: string) {
  const [row] = await getDb().select({ status: schema.combineRuns.status }).from(schema.combineRuns).where(eq(schema.combineRuns.id, id));
  return row?.status;
}

/** Live, non-canary members of the theme. */
async function members(): Promise<Array<{ id: string; tier: string }>> {
  return getDb()
    .select({ id: schema.items.id, tier: schema.items.tier })
    .from(schema.itemCombineThemes)
    .innerJoin(schema.items, eq(schema.items.id, schema.itemCombineThemes.itemId))
    .where(and(eq(schema.itemCombineThemes.themeCode, THEME), eq(schema.items.status, "live"), eq(schema.items.isCanary, false)));
}

beforeAll(async () => {
  admin = await user("impact-admin");
  await makeAdmin(admin);
  player = await user("impact-player");
  const [s] = await getDb().select({ code: schema.sources.code }).from(schema.sources).limit(1);
  source = s.code;
  // Today's Daily link is stored on first play.
  expect((await player.get("/api/link")).status).toBe(200);
});

afterAll(async () => {
  const db = getDb();
  const [made] = await db.select({ id: schema.items.id }).from(schema.items).where(eq(schema.items.slug, newItemSlug));
  // Through the route, so the server's snapshot drops it too.
  if (made) expect((await admin.req("DELETE", `/api/admin/items/${made.id}`, {})).status).toBe(200);
  if (batchIds.length) await db.delete(schema.kbProposalBatches).where(inArray(schema.kbProposalBatches.id, batchIds));
  await db.delete(schema.kbProposalBatches).where(like(schema.kbProposalBatches.title, `%${tag}%`));
  if (runIds.length) await db.delete(schema.combineRuns).where(inArray(schema.combineRuns.id, runIds));
  await cleanup();
});

describe("play-affecting proposals", () => {
  it("a promote made a real recipe: the report shows it; pinned runs play on, older runs end (T-0767)", async () => {
    const db = getDb();
    // From the bundle Combine plays: a promote (one-part recipe), and a base
    // ingredient (dealt, made by nothing in the theme) that isn't made from
    // the promote's output, so adding it can't close a cycle (that would cut
    // off half the theme, which the report rightly blocks).
    const snap = buildSnapshot(await loadRowsFromDb({ liveOnly: true }));
    const bundle = buildThemeBundle(snap, THEME, 0, "endless");
    let promote: { recipeId: string; out: string; part: string } | null = null;
    let extra: { id: string } | null = null;
    for (const r of bundle.recipes.filter((x) => x.all.length === 1)) {
      const base = bundle.base.find((id) => id !== r.out && id !== r.all[0] && !ancestors(snap, id).has(r.out));
      if (base) {
        promote = { recipeId: r.id, out: r.out, part: r.all[0] };
        extra = { id: base };
        break;
      }
    }
    expect(promote, "a promote in the theme").toBeTruthy();
    // A run pinned to the content it started on (every new run is), and one
    // started before pinning: no bundle key, so it plays the live bundle.
    const run = await startRun();
    const old = await startRun(await user("impact-old-run"));
    expect((await getDb().select({ k: schema.combineRuns.bundleKey }).from(schema.combineRuns).where(eq(schema.combineRuns.id, run)))[0].k).toBeTruthy();
    await getDb().update(schema.combineRuns).set({ bundleKey: null }).where(eq(schema.combineRuns.id, old));

    const b = await batch("Promote");
    const p = proposalOf(await file(b, { op: "recipe.parts", target: promote!.recipeId, payload: { add: [{ type: "f", item: extra!.id }] } }));
    expect(p).toMatchObject({ playClass: "C", status: "open" });

    const dry = await impact(b);
    expect(dry.outcomes).toEqual([{ id: p.id, batchId: b, status: "applied", reason: null }]);
    expect(dry.report.blocking).toEqual([]);
    const theme = dry.report.themes.find((t) => t.theme === THEME)!;
    expect(theme.changed).toBe(true);
    expect(theme.promotes.after).toBe(theme.promotes.before - 1);
    expect(theme.recipes.added.length).toBe(1);
    expect(dry.report.runs.find((r) => r.theme === THEME)?.count ?? 0).toBeGreaterThan(0);
    expect(dry.report.warnings.map((w) => w.code)).toContain("runs_end");
    expect(dry.report.notes.join(" ")).toMatch(/keep playing on the content they started on/);
    // The dry run wrote nothing.
    expect((await db.select().from(schema.links).where(and(eq(schema.links.recipeId, promote!.recipeId), eq(schema.links.targetItemId, extra!.id)))).length).toBe(0);
    expect(await runStatus(run)).toBe("active");

    // Warnings need the key of the report the admin saw.
    const unsighted = await approve(b, [p]);
    expect(unsighted.status, unsighted.text).toBe(409);
    expect(unsighted.json).toMatchObject({ error: "impact_changed" });

    const res = await approve(b, [p], dry.report.key);
    expect(res.status, res.text).toBe(200);
    const done = KbApproveResponse.parse(res.json);
    expect(done.outcomes[0].status).toBe("applied");
    expect(done.invalidatedRuns).toBeGreaterThan(0);
    expect(await runStatus(old)).not.toBe("active");
    expect(await runStatus(run)).toBe("active");
    // The pinned run still answers on the bundle it started on.
    const view = await player.get(`/api/combine/runs/${run}/move`);
    expect(view.status, view.text).toBe(200);
    const ended = done.report!.themes.filter((t) => t.changed).map((t) => t.theme);
    expect(ended).toContain(THEME);

    // Put it back the same way.
    const back = await batch("Promote back");
    const undo = proposalOf(await file(back, { op: "recipe.parts", target: promote!.recipeId, payload: { remove: [extra!.id] } }));
    const undoDry = await impact(back);
    expect(undoDry.report.themes.find((t) => t.theme === THEME)?.promotes.after).toBe(theme.promotes.before);
    expect((await approve(back, [undo], undoDry.report.key)).status).toBe(200);
  });

  it("an item-level link must cite sources, and ends no run", async () => {
    const inTheme = await members();
    const db = getDb();
    let pair: [string, string] | null = null;
    for (const a of inTheme.slice(0, 20)) {
      for (const c of inTheme.slice(20, 40)) {
        const [l] = await db
          .select({ id: schema.links.id })
          .from(schema.links)
          .where(and(eq(schema.links.itemId, a.id), eq(schema.links.targetItemId, c.id)));
        if (!l) {
          pair = [a.id, c.id];
          break;
        }
      }
      if (pair) break;
    }
    expect(pair).toBeTruthy();
    const run = await startRun();
    const b = await batch("Link");
    const body = { op: "link.add", target: pair![0], payload: { type: "n", to: pair![1] } };
    expect((await file(b, { ...body, sources: [] }, 400)).json).toMatchObject({ error: "sources_required" });
    expect((await file(b, { ...body, sources: [`src:nope-${tag}`] }, 400)).json).toMatchObject({ error: "unknown_source" });
    const p = proposalOf(await file(b, body));
    expect(p.playClass).toBe("L");

    const dry = await impact(b);
    expect(dry.report.blocking).toEqual([]);
    expect(dry.report.themes).toEqual([]);
    expect(dry.report.runs).toEqual([]);
    const done = KbApproveResponse.parse((await approve(b, [p], dry.report.key)).json);
    expect(done.outcomes[0].status).toBe("applied");
    expect(done.invalidatedRuns).toBe(0);
    expect(await runStatus(run)).toBe("active");

    const [link] = await db
      .select({ id: schema.links.id })
      .from(schema.links)
      .where(and(eq(schema.links.itemId, pair![0]), eq(schema.links.targetItemId, pair![1]), eq(schema.links.type, "n")));
    const rm = await batch("Link removed");
    const r = proposalOf(await file(rm, { op: "link.remove", target: link.id, payload: {} }));
    const rmDry = await impact(rm);
    expect(KbApproveResponse.parse((await approve(rm, [r], rmDry.report.key)).json).invalidatedRuns).toBe(0);
    expect(await runStatus(run)).toBe("active");
    expect((await db.select().from(schema.links).where(eq(schema.links.id, link.id))).length).toBe(0);
  });

  it("a new item, two recipes and its publishing go in one batch (T-0768)", async () => {
    const db = getDb();
    const bundle = buildThemeBundle(buildSnapshot(await loadRowsFromDb({ liveOnly: true })), THEME, 0, "endless");
    const fundamentals = bundle.base.slice(0, 2).map((id) => ({ id }));
    const others = bundle.base.slice(2, 4).map((id) => ({ id }));
    const [kind] = await db.select({ code: schema.kinds.code }).from(schema.kinds).limit(1);
    const b = await batch("New item");
    const name = `kb impact ${tag}`;
    expect((await file(b, { op: "item.add", target: "wrong-slug", payload: { name, tier: "M", kind: kind.code, fact: "A test item." } }, 400)).json).toMatchObject({ error: "slug_mismatch" });
    const add = proposalOf(await file(b, { op: "item.add", target: newItemSlug, payload: { name, tier: "M", kind: kind.code, fact: "A test item." } }));
    // Later proposals name it by slug before it exists.
    const recipe = proposalOf(
      await file(b, { op: "recipe.add", target: newItemSlug, payload: { parts: fundamentals.map((f) => ({ type: "f", item: f.id })) } }),
    );
    // A second recipe for the same item no longer goes stale behind the first.
    const second = proposalOf(
      await file(b, { op: "recipe.add", target: newItemSlug, payload: { label: "second", parts: others.map((f) => ({ type: "f", item: f.id })) } }),
    );
    let publish = proposalOf(await file(b, { op: "item.publish", target: newItemSlug, payload: {} }));
    // A revise with no changes refreshes it (U5).
    const refreshed = await admin.req("PATCH", `/api/admin/kb/proposals/${publish.id}`, { body: {}, headers: MCP });
    expect(refreshed.status, refreshed.text).toBe(200);
    expect(proposalOf(refreshed).revision).toBe(publish.revision + 1);
    publish = proposalOf(refreshed);
    const id = itemIdForSlug(newItemSlug);
    expect([recipe.target, publish.target]).toEqual([id, id]);
    expect(add.target).toBe(newItemSlug);

    // Publishing alone fails: the item isn't there.
    const alone = await impact(b);
    expect(alone.outcomes.map((o) => o.status)).toEqual(["applied", "applied", "applied", "applied"]);
    expect(alone.report.notes.join(" ")).toContain("Newly published");
    expect((await db.select().from(schema.items).where(eq(schema.items.id, id))).length).toBe(0);

    const done = KbApproveResponse.parse((await approve(b, [add, recipe, second, publish], alone.report.key)).json);
    expect(done.outcomes.map((o) => o.status)).toEqual(["applied", "applied", "applied", "applied"]);
    const recipes = await db.select({ label: schema.recipes.label }).from(schema.recipes).where(eq(schema.recipes.itemId, id));
    expect(recipes.map((r) => r.label).sort()).toEqual([null, "second"].sort());
    const [row] = await db.select({ status: schema.items.status, slug: schema.items.slug }).from(schema.items).where(eq(schema.items.id, id));
    expect(row).toEqual({ status: "live", slug: newItemSlug });
    expect((await admin.get(`/i/${newItemSlug}`)).status).toBe(200);
  });

  it("removing a theme member shows the theme and its player counts", async () => {
    const [m] = await members();
    const b = await batch("Member");
    proposalOf(await file(b, { op: "theme.members", target: THEME, payload: { remove: [m.id] } }));
    const dry = await impact(b);
    const t = dry.report.themes.find((x) => x.theme === THEME)!;
    expect(t.changed).toBe(true);
    expect(t.members.after).toBeLessThan(t.members.before);
    expect(dry.report.completion.map((c) => c.theme)).toContain(THEME);
    expect((await file(b, { op: "theme.members", target: THEME, payload: { remove: [itemIdForSlug(`nope-${tag}`)] } }, 400)).json).toMatchObject({
      error: "not_a_member",
    });
  });

  it("breaking today's Combine daily or Daily link blocks approval and writes nothing", async () => {
    const db = getDb();
    const [cd] = await db
      .select({ payload: schema.combineDailies.payload, day: schema.combineDailies.day })
      .from(schema.combineDailies)
      .where(eq(schema.combineDailies.themeCode, THEME))
      .orderBy(sql`abs(to_date(${schema.combineDailies.day}, 'YYYY-MM-DD') - current_date)`)
      .limit(1);
    const [link] = await db.select().from(schema.dailyPuzzles).orderBy(sql`${schema.dailyPuzzles.date} desc`).limit(1);
    const targets = [link.startItemId, ...(cd ? [(cd.payload as { manifest: string[] }).manifest[0]] : [])];
    const b = await batch("Break dailies");
    const picks: Proposal[] = [];
    for (const t of [...new Set(targets)]) picks.push(proposalOf(await file(b, { op: "item.archive", target: t, payload: {} })));

    const dry = await impact(b);
    const codes = dry.report.blocking.map((f) => f.code);
    expect(codes.length).toBeGreaterThan(0);
    expect(codes.some((c) => ["link_daily_broken", "combine_daily_broken", "orphan", "unbuildable_member"].includes(c))).toBe(true);
    expect(codes).not.toContain("archive_found_item");

    const res = await approve(b, picks, dry.report.key);
    expect(res.status, res.text).toBe(409);
    expect(res.json).toMatchObject({ error: "impact_blocked" });
    const still = await db.select({ status: schema.items.status }).from(schema.items).where(inArray(schema.items.id, targets));
    expect(still.every((r) => r.status === "live")).toBe(true);
  });

  it("the theme builder's members route writes through the shared membership code", async () => {
    // The unpublished theme: no player can be in it.
    const db = getDb();
    const [theme] = await db.select({ v: schema.combineThemes.collectionVersion }).from(schema.combineThemes).where(eq(schema.combineThemes.code, "everyday"));
    if (!theme) return;
    const inThemes = new Set((await db.select({ id: schema.itemCombineThemes.itemId }).from(schema.itemCombineThemes).where(eq(schema.itemCombineThemes.themeCode, "everyday"))).map((r) => r.id));
    const candidate = (await members()).find((m) => !inThemes.has(m.id))!;
    const add = await admin.post("/api/admin/combine-themes/everyday/members", { add: [candidate.id], applyClosure: false, force: true });
    expect(add.status, add.text).toBe(200);
    expect((add.json as { applied: { manual: string[] } }).applied.manual).toEqual([candidate.id]);
    expect((add.json as { members: string[] }).members).toContain(candidate.id);
    const rm = await admin.post("/api/admin/combine-themes/everyday/members", { remove: [candidate.id], force: true });
    expect(rm.status, rm.text).toBe(200);
    expect((rm.json as { members: string[] }).members).not.toContain(candidate.id);
    const [after] = await db.select({ v: schema.combineThemes.collectionVersion }).from(schema.combineThemes).where(eq(schema.combineThemes.code, "everyday"));
    expect(after.v).toBeGreaterThanOrEqual(theme.v + 2);
  });

  it("canaries stay with the owner", async () => {
    const db = getDb();
    const [canaryLink] = await db.select({ id: schema.links.id }).from(schema.links).where(eq(schema.links.isCanary, true)).limit(1);
    const b = await batch("Canary");
    if (canaryLink) {
      expect((await file(b, { op: "link.confidence", target: canaryLink.id, payload: { confidence: "debated" } }, 409)).json).toMatchObject({ error: "canary_link" });
    }
    const [canaryItem] = await db.select({ id: schema.items.id }).from(schema.items).where(eq(schema.items.isCanary, true)).limit(1);
    const [other] = await db.select({ id: schema.items.id }).from(schema.items).where(and(eq(schema.items.isCanary, false), ne(schema.items.status, "draft"))).limit(1);
    if (canaryItem) {
      expect((await file(b, { op: "link.add", target: other.id, payload: { type: "s", to: canaryItem.id } }, 409)).json).toMatchObject({ error: "canary_item" });
    }
  });
});
