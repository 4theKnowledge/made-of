/**
 * The KB MCP tool gaps found in use (docs/runbooks/14_12_2026-KB-MCP-TOOL-GAPS.md):
 * a batch's author edits and closes it (U3), filing says the room left (U4),
 * item search and lookup see items other batches propose (U6, U7), a batch
 * may name another open batch's new items and waits for it (U2), several
 * batches are measured together (U11), the report shows shared recipes,
 * partner counts and age moves (U8, U9, U13), and evidence names a link by
 * its ends so it can follow the recipe that adds it (U12).
 */

import { randomUUID } from "node:crypto";
import { and, eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/db/client";
import { itemIdForSlug } from "@/data/rows";
import { buildThemeBundle } from "@/combine/data";
import { loadRowsFromDb } from "@/graph/load";
import { buildSnapshot } from "@/graph/snapshot";
import {
  KbBatchCloseResponse,
  KbBatchResponse,
  KbImpactResponse,
  KbItemLookupResponse,
  KbItemSearchResponse,
  KbProposalResponse,
} from "@made-of/contract/admin-kb";
import { cleanup, user, type Client } from "./harness";
import { makeAdmin } from "./db";

const MCP = { "x-made-of-client": "kb-mcp" };
const tag = randomUUID().slice(0, 8);
const THEME = "everything";
const newSlug = `kb-tools-${tag}`;
const newName = `kb tools ${tag}`;

let admin: Client;
let source: string;
const batchIds: string[] = [];

type Proposal = ReturnType<typeof KbProposalResponse.parse>["proposal"];

async function batch(title: string, extra: Record<string, unknown> = {}, status = 201): Promise<string> {
  const res = await admin.req("POST", "/api/admin/kb/batches", {
    body: { title: `${title} ${tag}`, taskId: "T-0771", summary: "contract test", ...extra },
    headers: MCP,
  });
  expect(res.status, res.text).toBe(status);
  const id = (res.json as { batch?: { id: string } }).batch?.id ?? "";
  if (id) batchIds.push(id);
  return id;
}

async function file(batchId: string, body: Record<string, unknown>, status = 201) {
  const res = await admin.req("POST", `/api/admin/kb/batches/${batchId}/proposals`, {
    body: { rationale: "Contract test of the KB tool gaps.", sources: [source], ...body },
    headers: MCP,
  });
  expect(res.status, res.text).toBe(status);
  return res;
}
const proposalOf = (res: { json: unknown }): Proposal => KbProposalResponse.parse(res.json).proposal;

async function approve(batchId: string, picks: Proposal[], impactKey?: string) {
  return admin.post(`/api/admin/kb/batches/${batchId}/approve`, {
    proposals: picks.map((p) => ({ id: p.id, revision: p.revision })),
    impactKey,
  });
}

beforeAll(async () => {
  admin = await user("kb-tools-admin");
  await makeAdmin(admin);
  const [s] = await getDb().select({ code: schema.sources.code }).from(schema.sources).limit(1);
  source = s.code;
});

afterAll(async () => {
  const db = getDb();
  const [made] = await db.select({ id: schema.items.id }).from(schema.items).where(eq(schema.items.slug, newSlug));
  if (made) expect((await admin.req("DELETE", `/api/admin/items/${made.id}`, {})).status).toBe(200);
  if (batchIds.length) await db.delete(schema.kbProposalBatches).where(inArray(schema.kbProposalBatches.id, batchIds));
  await db.delete(schema.kbProposalBatches).where(like(schema.kbProposalBatches.title, `%${tag}%`));
  await cleanup();
});

describe("KB tool gaps", () => {
  it("the author edits a batch, sees the room left, and closes it (U3, U4)", async () => {
    const b = await batch("Edit and close");
    const edited = await admin.req("PATCH", `/api/admin/kb/batches/${b}`, { body: { summary: "the real summary" }, headers: MCP });
    expect(edited.status, edited.text).toBe(200);
    expect((edited.json as { batch: { summary: string } }).batch.summary).toBe("the real summary");
    // Another client may not.
    expect((await admin.req("PATCH", `/api/admin/kb/batches/${b}`, { body: { summary: "x" } })).status).toBe(403);

    const [item] = await getDb().select({ id: schema.items.id }).from(schema.items).where(eq(schema.items.status, "live")).limit(1);
    const res = await file(b, { op: "item.text", target: item.id, payload: { tags: [`kb-tools-${tag}`] } });
    expect(KbProposalResponse.parse(res.json).room).toBe(199);

    const closed = await admin.req("POST", `/api/admin/kb/batches/${b}/close`, { body: {}, headers: MCP });
    expect(closed.status, closed.text).toBe(200);
    const body = KbBatchCloseResponse.parse(closed.json);
    expect(body.withdrawn).toBe(1);
    expect(body.batch.closedAt).toBeTruthy();
    expect((await file(b, { op: "item.text", target: item.id, payload: { tags: ["x"] } }, 409)).json).toMatchObject({ error: "batch_closed" });
    expect((await admin.req("PATCH", `/api/admin/kb/batches/${b}`, { body: { title: "again" }, headers: MCP })).status).toBe(409);
  });

  it("a batch names another open batch's new item, waits for it, and is measured with it (U2, U6, U7, U11, U12, U8)", async () => {
    const db = getDb();
    const snap = buildSnapshot(await loadRowsFromDb({ liveOnly: true }));
    const bundle = buildThemeBundle(snap, THEME, 0, "endless");
    // A live recipe of two parts, to copy: the new item shares it (U8).
    const copied = bundle.recipes.find((r) => r.all.length === 2 && r.from.length === 2)!;
    const [kind] = await db.select({ code: schema.kinds.code }).from(schema.kinds).limit(1);

    // Batch A adds the item with its recipe; batch B, which depends on it,
    // puts it in the theme and evidences its recipe before either exists.
    const a = await batch("New item");
    const add = proposalOf(await file(a, { op: "item.add", target: newSlug, payload: { name: newName, tier: "M", kind: kind.code, fact: "A test item." } }));
    const recipe = proposalOf(await file(a, { op: "recipe.add", target: newSlug, payload: { parts: copied.from.map((id) => ({ type: "f", item: id })) } }));
    const publish = proposalOf(await file(a, { op: "item.publish", target: newSlug, payload: {} }));

    // Others see it before it exists (U6, U7).
    const search = KbItemSearchResponse.parse((await admin.get("/api/admin/kb/items", { q: newSlug, proposed: "1" })).json);
    expect(search.proposed?.map((p) => [p.slug, p.batchId])).toEqual([[newSlug, a]]);
    const looked = KbItemLookupResponse.parse((await admin.get("/api/admin/kb/items/lookup", { refs: `${newSlug},${copied.from[0]}`, theme: THEME })).json);
    expect(looked.items[0]).toMatchObject({ ref: newSlug, id: null, proposed: { batchId: a } });
    expect(looked.items[1]).toMatchObject({ id: copied.from[0], status: "live", inTheme: true, proposed: null });

    // Without the dependency, another batch can't name it.
    const lone = await batch("Without dependency");
    expect((await file(lone, { op: "theme.members", target: THEME, payload: { add: [newSlug] } }, 404)).json).toMatchObject({ error: "unknown_item" });

    const b = await batch("Uses the new item", { dependsOn: [a] });
    const member = proposalOf(await file(b, { op: "theme.members", target: THEME, payload: { add: [newSlug] } }));
    // Evidence on the link A's recipe adds, before it exists (U12).
    const evidence = proposalOf(
      await file(b, {
        op: "evidence.part",
        target: newSlug,
        payload: { linkType: "f", part: copied.from[0], type: "process", stance: "supports", summary: "The test source says so.", sources: [source] },
      }),
    );
    expect(evidence.target).toBe(itemIdForSlug(newSlug));
    // Evidence naming a link nobody adds is refused.
    expect(
      (await file(b, { op: "evidence.part", target: newSlug, payload: { linkType: "w", part: copied.from[0], type: "process", stance: "supports", summary: "Nothing adds this link.", sources: [source] } }, 404)).json,
    ).toMatchObject({ error: "not_found" });

    // A dependency can't loop back.
    expect((await admin.req("PATCH", `/api/admin/kb/batches/${a}`, { body: { dependsOn: [b] }, headers: MCP })).json).toMatchObject({ error: "dependency_cycle" });

    // The batch view names the dependency and what it still has to decide.
    expect(KbBatchResponse.parse((await admin.get(`/api/admin/kb/batches/${b}`)).json).dependencies).toEqual([{ id: a, title: `New item ${tag}`, pending: 3 }]);

    // Measured on its own, its dependency is applied first (U2).
    const own = KbImpactResponse.parse((await admin.get(`/api/admin/kb/batches/${b}/impact`)).json);
    expect(own.batches).toEqual([a, b]);
    expect(own.outcomes.map((o) => [o.batchId, o.status])).toEqual([
      [a, "applied"],
      [a, "applied"],
      [a, "applied"],
      [b, "applied"],
      [b, "applied"],
    ]);
    // The new item shares the copied recipe (U8), and its parts are used once more (U13).
    expect(own.report.shared?.some((s) => s.item === newName && s.batchId === null)).toBe(true);
    for (const id of copied.from) {
      const name = bundle.items.get(id)!.name;
      const p = own.report.partners?.find((x) => x.theme === THEME && x.item === name);
      expect(p && p.after - p.before, name).toBe(1);
    }
    expect(own.report.themes.find((t) => t.theme === THEME)?.ageMoves).toBeDefined();

    // Together, in the order given (U11).
    const both = KbImpactResponse.parse((await admin.get("/api/admin/kb/impact", { batches: `${a},${b}` })).json);
    expect(both.batches).toEqual([a, b]);
    expect((await admin.get("/api/admin/kb/impact", { batches: "nope" })).status).toBe(400);

    // Approval waits for the dependency.
    expect((await approve(b, [member, evidence], own.report.key)).json).toMatchObject({ error: "depends_on_open" });
    const ra = KbImpactResponse.parse((await admin.get(`/api/admin/kb/batches/${a}/impact`)).json);
    const okA = await approve(a, [add, recipe, publish], ra.report.key);
    expect(okA.status, okA.text).toBe(200);
    const rb = KbImpactResponse.parse((await admin.get(`/api/admin/kb/batches/${b}/impact`)).json);
    expect(rb.batches).toEqual([b]);
    const done = await approve(b, [member, evidence], rb.report.key);
    expect(done.status, done.text).toBe(200);
    expect((done.json as { outcomes: Array<{ status: string }> }).outcomes.map((o) => o.status)).toEqual(["applied", "applied"]);

    const [link] = await db
      .select({ id: schema.links.id })
      .from(schema.links)
      .innerJoin(schema.recipes, eq(schema.recipes.id, schema.links.recipeId))
      .where(and(eq(schema.recipes.itemId, itemIdForSlug(newSlug)), eq(schema.links.targetItemId, copied.from[0])));
    const ev = await db.select().from(schema.linkEvidence).where(eq(schema.linkEvidence.linkId, link.id));
    expect(ev.length).toBe(1);
  });
});
