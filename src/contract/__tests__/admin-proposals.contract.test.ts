/**
 * Knowledge-base proposals (T-0689, KB playbook section 5): filing writes
 * nothing; approval applies in one go, marks changed proposals stale, fails
 * ones whose dependency was left out, and records who approved what;
 * rejection keeps a note; revert undoes an applied edit.
 */

import { randomUUID } from "node:crypto";
import { and, eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/db/client";
import {
  KbApproveResponse,
  KbAuditTrendsResponse,
  KbBatchListResponse,
  KbHistoryResponse,
  KbBatchResponse,
  KbProposalListResponse,
  KbProposalResponse,
} from "@made-of/contract/admin-kb";
import { cleanup, guest, user, type Client } from "./harness";
import { makeAdmin } from "./db";

const MCP = { "x-made-of-client": "kb-mcp" };
const tag = randomUUID().slice(0, 8);
const code = `src:proposal-${tag}`;

let admin: Client;
let item: { id: string; slug: string; name: string; fact: string; symbol: string | null };
let linkId: string;
const batchIds: string[] = [];

type Proposal = ReturnType<typeof KbProposalResponse.parse>["proposal"];

async function batch(title: string): Promise<string> {
  const res = await admin.req("POST", "/api/admin/kb/batches", {
    body: { title: `${title} ${tag}`, taskId: "T-0689", summary: "contract test" },
    headers: MCP,
  });
  expect(res.status, res.text).toBe(201);
  const id = (res.json as { batch: { id: string } }).batch.id;
  batchIds.push(id);
  return id;
}

async function file(batchId: string, body: Record<string, unknown>, status = 201) {
  const res = await admin.req("POST", `/api/admin/kb/batches/${batchId}/proposals`, {
    body: { rationale: "Contract test of the proposal loop.", ...body },
    headers: MCP,
  });
  expect(res.status, res.text).toBe(status);
  return res;
}

const proposalOf = (res: { json: unknown }): Proposal => KbProposalResponse.parse(res.json).proposal;

async function approve(batchId: string, picks: Proposal[]) {
  return admin.post(`/api/admin/kb/batches/${batchId}/approve`, {
    proposals: picks.map((p) => ({ id: p.id, revision: p.revision })),
  });
}

const factNow = async () =>
  (await getDb().select({ fact: schema.items.fact }).from(schema.items).where(eq(schema.items.id, item.id)))[0].fact;

beforeAll(async () => {
  admin = await user("proposals-admin");
  await makeAdmin(admin);
  const db = getDb();
  const [row] = await db
    .select({
      id: schema.items.id,
      slug: schema.items.slug,
      name: schema.items.name,
      fact: schema.items.fact,
      symbol: schema.items.symbol,
    })
    .from(schema.items)
    .where(and(eq(schema.items.status, "live"), eq(schema.items.isCanary, false)))
    .limit(1);
  item = row;
  const [link] = await db.select({ id: schema.links.id }).from(schema.links).where(eq(schema.links.isCanary, false)).limit(1);
  linkId = link.id;
});

afterAll(async () => {
  const db = getDb();
  await admin.req("PATCH", `/api/admin/items/${item.id}`, { body: { fact: item.fact, symbol: item.symbol } });
  await db.delete(schema.linkEvidence).where(like(schema.linkEvidence.summary, `%${tag}%`));
  await db.delete(schema.sources).where(eq(schema.sources.code, code));
  if (batchIds.length) {
    // Revert batches undo proposals of ours; their titles don't carry the tag.
    const reverts = await db
      .select({ batchId: schema.kbProposals.batchId })
      .from(schema.kbProposals)
      .where(
        inArray(
          schema.kbProposals.revertOf,
          db.select({ id: schema.kbProposals.id }).from(schema.kbProposals).where(inArray(schema.kbProposals.batchId, batchIds)),
        ),
      );
    const ids = [...batchIds, ...reverts.map((r) => r.batchId)];
    await db.delete(schema.kbProposalBatches).where(inArray(schema.kbProposalBatches.id, ids));
  }
  await db.delete(schema.kbProposalBatches).where(like(schema.kbProposalBatches.title, `%${tag}%`));
  await cleanup();
});

describe("knowledge-base proposals", () => {
  it("refuses guests", async () => {
    expect((await guest().get("/api/admin/kb/batches")).status).toBe(401);
  });

  it("filing writes nothing; approval applies it once and records who approved it", async () => {
    const b = await batch("Facts");
    const fact = `Proposed fact ${tag}.`;
    const p = proposalOf(await file(b, { op: "item.text", target: item.id, payload: { fact } }));
    expect(p).toMatchObject({ status: "open", revision: 1, playClass: "N", client: "kb-mcp" });
    expect(p.expected).toEqual({ fact: item.fact });
    expect(await factNow()).toBe(item.fact);

    const inbox = KbBatchListResponse.parse((await admin.get("/api/admin/kb/batches")).json);
    const listed = inbox.batches.find((x) => x.id === b);
    expect(listed).toMatchObject({ allNeutral: true, counts: { open: 1 }, ops: { "item.text": 1 } });

    const view = KbBatchResponse.parse((await admin.get(`/api/admin/kb/batches/${b}`)).json);
    expect(view.proposals[0].view.title).toBe(item.name);

    // A stale revision refuses the lot.
    expect((await approve(b, [{ ...p, revision: 2 }])).status).toBe(409);

    const res = await approve(b, [p]);
    expect(res.status, res.text).toBe(200);
    expect(KbApproveResponse.parse(res.json).outcomes).toEqual([{ id: p.id, batchId: b, status: "applied", reason: null }]);
    expect(await factNow()).toBe(fact);
    expect((await admin.get(`/i/${item.slug}`)).text).toContain(fact);

    const [audit] = await getDb().select().from(schema.adminAudit).where(eq(schema.adminAudit.proposalId, p.id));
    expect(audit).toMatchObject({ method: "APPLY", path: "kb:item.text", targetId: item.id, client: "kb-proposal" });

    // Applied is final.
    expect((await approve(b, [p])).status).toBe(409);
    const again = await admin.req("PATCH", `/api/admin/kb/proposals/${p.id}`, { body: { rationale: "Changed my mind about it." }, headers: MCP });
    expect(again.status).toBe(409);

    // Revert puts the old fact back; a second revert finds it changed.
    const rev = await admin.post(`/api/admin/kb/proposals/${p.id}/revert`);
    expect(rev.status, rev.text).toBe(200);
    expect(await factNow()).toBe(item.fact);
    expect((await admin.post(`/api/admin/kb/proposals/${p.id}/revert`)).status).toBe(409);
  });

  it("stamps an approved fact with its recipes, and a recipe change makes it stale (T-0788)", async () => {
    const db = getDb();
    const keyNow = async () =>
      (await db.select({ k: schema.items.factRecipeKey }).from(schema.items).where(eq(schema.items.id, item.id)))[0].k;
    const facts = async () => {
      const res = await admin.get(`/api/admin/kb/audit/facts?code=fact_stale&limit=50`);
      expect(res.status, res.text).toBe(200);
      return (res.json as { findings: Array<{ item?: { id: string } }> }).findings.map((f) => f.item?.id);
    };
    const b = await batch("Fact stamp");
    const p = proposalOf(await file(b, { op: "item.text", target: item.id, payload: { fact: `Stamped fact ${tag}.` } }));
    expect((await approve(b, [p])).status).toBe(200);
    const key = await keyNow();
    expect(key).toMatch(/^[0-9a-f]{16}$/);
    expect(await facts()).not.toContain(item.id);

    // A batch that adds a recipe warns, before approval, that the fact is stale.
    const [src] = await db.select({ code: schema.sources.code }).from(schema.sources).limit(1);
    const part = (
      await db
        .select({ id: schema.items.id })
        .from(schema.items)
        .where(and(eq(schema.items.status, "live"), eq(schema.items.isCanary, false)))
        .limit(2)
    ).find((x) => x.id !== item.id)!;
    const rb = await batch("Recipe changes a stamped fact");
    await file(rb, {
      op: "recipe.add",
      target: item.id,
      payload: { label: `test ${tag}`, parts: [{ item: part.id, type: "f", confidence: "established" }] },
      sources: [src.code],
    });
    const imp = await admin.get(`/api/admin/kb/batches/${rb}/impact`);
    expect(imp.status, imp.text).toBe(200);
    const warnings = (imp.json as { report: { warnings: Array<{ code: string; message: string }> } }).report.warnings;
    expect(warnings.find((w) => w.code === "fact_stale")?.message).toContain(item.name);

    // An admin edit elsewhere adds a link: the fact no longer matches.
    const [other] = await db.select({ id: schema.items.id }).from(schema.items).where(eq(schema.items.isCanary, false)).limit(2);
    const [added] = await db
      .insert(schema.links)
      .values({ itemId: item.id, type: "n", targetItemId: other.id === item.id ? (await db.select({ id: schema.items.id }).from(schema.items).limit(2))[1].id : other.id, confidence: "hypothesis" })
      .returning({ id: schema.links.id });
    try {
      expect(await facts()).toContain(item.id);
      // Confirming the fact as it stands re-stamps it without changing it (T-0791).
      const cb = await batch("Fact confirm");
      await file(cb, { op: "item.fact_confirm", target: item.id, payload: { fact: "Not the fact." } }, 409);
      const c = proposalOf(await file(cb, { op: "item.fact_confirm", target: item.id, payload: { fact: `Stamped fact ${tag}.` } }));
      expect(c).toMatchObject({ playClass: "N", expected: { fact: `Stamped fact ${tag}.` } });
      expect((await approve(cb, [c])).status).toBe(200);
      expect(await factNow()).toBe(`Stamped fact ${tag}.`);
      expect(await facts()).not.toContain(item.id);
      // Confirming it again changes nothing, so it is refused.
      await file(cb, { op: "item.fact_confirm", target: item.id, payload: { fact: `Stamped fact ${tag}.` } }, 409);
      await db.update(schema.items).set({ factRecipeKey: key }).where(eq(schema.items.id, item.id));
      expect(await facts()).toContain(item.id);
      // Saving the fact again in the editor re-stamps it.
      expect((await admin.req("PATCH", `/api/admin/items/${item.id}`, { body: { fact: `Stamped fact ${tag}.` } })).status).toBe(200);
      expect(await keyNow()).not.toBe(key);
      expect(await facts()).not.toContain(item.id);
    } finally {
      await db.delete(schema.links).where(eq(schema.links.id, added.id));
      await db.update(schema.items).set({ fact: item.fact, factRecipeKey: null }).where(eq(schema.items.id, item.id));
    }
  });

  it("adds a sub-kind and sets an item's sub-kind, and never lets a sub-kind be an item's kind (T-0802)", async () => {
    const db = getDb();
    const [{ kind }] = await db.select({ kind: schema.items.kind }).from(schema.items).where(eq(schema.items.id, item.id));
    const sub = `t-${tag}`;
    const other = (await db.select({ code: schema.kinds.code }).from(schema.kinds)).find((k) => k.code !== kind)!.code;
    try {
      const b = await batch("Sub-kinds");
      const add = proposalOf(
        await file(b, { op: "kind.add", target: sub, payload: { parent: kind, label: `Test ${tag}`, description: "Contract test sub-kind." } }),
      );
      expect(add).toMatchObject({ playClass: "N" });
      // Refused: a top-level kind as a sub-kind, a sub-kind of a sub-kind.
      expect((await file(b, { op: "item.subkind", target: item.id, payload: { subkind: other } }, 400)).json).toMatchObject({ error: "not_a_subkind" });
      await file(b, { op: "kind.add", target: `${sub}-x`, payload: { parent: sub, label: "Nested", description: "No." } }, 404);
      // The sub-kind added earlier in the batch counts.
      const set = proposalOf(await file(b, { op: "item.subkind", target: item.id, payload: { subkind: sub } }));
      expect((await approve(b, [add, set])).status).toBe(200);
      const [row] = await db.select({ parent: schema.kinds.parent }).from(schema.kinds).where(eq(schema.kinds.code, sub));
      expect(row.parent).toBe(kind);
      const [it1] = await db.select({ subkind: schema.items.subkind }).from(schema.items).where(eq(schema.items.id, item.id));
      expect(it1.subkind).toBe(sub);

      const audit = await admin.get(`/api/admin/kb/audit/kinds?limit=50&code=subkind_mismatch`);
      expect(audit.status, audit.text).toBe(200);
      expect((audit.json as { findings: Array<{ item?: { id: string } }> }).findings.map((f) => f.item?.id)).not.toContain(item.id);

      // A sub-kind is never an item's kind: not by proposal, not in the editor.
      const c = await batch("Sub-kind as kind");
      expect((await file(c, { op: "item.structure", target: item.id, payload: { kind: sub } }, 400)).json).toMatchObject({ error: "subkind_as_kind" });
      expect((await admin.req("PATCH", `/api/admin/items/${item.id}`, { body: { kind: sub } })).status).toBe(400);
      // A sub-kind of another kind is refused in the editor too.
      expect((await admin.req("PATCH", `/api/admin/items/${item.id}`, { body: { subkind: other } })).status).toBe(400);

      // Its description is a proposal like any text.
      const t = proposalOf(await file(c, { op: "kind.text", target: sub, payload: { description: "Edited by the contract test." } }));
      expect((await approve(c, [t])).status).toBe(200);
      const [k2] = await db.select({ d: schema.kinds.description }).from(schema.kinds).where(eq(schema.kinds.code, sub));
      expect(k2.d).toBe("Edited by the contract test.");

      // The kind can't be deleted while it is in use.
      expect((await admin.req("DELETE", `/api/admin/kinds/${sub}`)).status).toBe(409);

      // The editors (T-0813): the item route carries the sub-kind, and /admin/kinds adds one
      // under a top-level kind only.
      const got = await admin.get(`/api/admin/items/${item.id}`);
      expect((got.json as { item: { subkind: string | null } }).item.subkind).toBe(sub);
      // The app's admin lists carry the label (T-0815).
      const list = await admin.get(`/api/admin/items?q=${encodeURIComponent(item.name)}&limit=50`);
      expect((list.json as { items: Array<{ id: string; subkindLabel?: string | null }> }).items.find((r) => r.id === item.id)?.subkindLabel).toBe(`Test ${tag}`);
      expect((await admin.req("POST", "/api/admin/kinds", { body: { code: `${sub}-y`, label: "Nested", parent: sub } })).json).toMatchObject({
        error: "nested_subkind",
      });
      expect((await admin.req("POST", "/api/admin/kinds", { body: { code: `${sub}-y`, label: "Orphan", parent: `no-${tag}` } })).status).toBe(400);
      const made = await admin.req("POST", "/api/admin/kinds", { body: { code: `${sub}-z`, label: "Sibling", parent: kind } });
      expect(made.status, made.text).toBe(201);
      expect((made.json as { kind: { parent: string | null } }).kind.parent).toBe(kind);
      // The kind with sub-kinds can't be deleted.
      expect((await admin.req("DELETE", `/api/admin/kinds/${kind}`)).status).toBe(409);
      expect((await admin.req("DELETE", `/api/admin/kinds/${sub}-z`)).status).toBe(200);
      // The editor clears a sub-kind with null.
      const cleared = await admin.req("PATCH", `/api/admin/items/${item.id}`, { body: { subkind: null } });
      expect((cleared.json as { item: { subkind: string | null } }).item.subkind).toBeNull();
    } finally {
      await db.update(schema.items).set({ subkind: null }).where(eq(schema.items.id, item.id));
      await db.delete(schema.kinds).where(inArray(schema.kinds.code, [`${sub}-z`, `${sub}-y`]));
      await db.delete(schema.kinds).where(eq(schema.kinds.code, sub));
    }
  });

  it("checks what it is given", async () => {
    const b = await batch("Checks");
    expect((await file(b, { op: "item.delete", target: item.id, payload: {} }, 400)).json).toMatchObject({ error: "unknown_op" });
    expect((await file(b, { op: "item.text", target: item.id, payload: { tier: "F" } }, 400)).json).toMatchObject({
      error: "invalid_payload",
    });
    expect((await file(b, { op: "item.text", target: item.id, payload: { fact: item.fact } }, 409)).json).toMatchObject({
      error: "no_change",
    });
    expect(
      (await file(b, { op: "item.pictogram", target: item.id, payload: { pictogram: "<script>x</script>" } }, 400)).json,
    ).toMatchObject({ error: "bad_pictogram" });
    expect((await file(b, { op: "link.note", target: randomUUID(), payload: { note: "x" } }, 404)).json).toMatchObject({
      error: "not_found",
    });
  });

  it("only the filing client may revise or withdraw", async () => {
    const b = await batch("Ownership");
    const p = proposalOf(await file(b, { op: "item.text", target: item.id, payload: { fact: `Owned ${tag}.` } }));
    expect((await admin.req("PATCH", `/api/admin/kb/proposals/${p.id}`, { body: { payload: { fact: `Web ${tag}.` } } })).status).toBe(403);
    expect((await admin.post(`/api/admin/kb/proposals/${p.id}/withdraw`)).status).toBe(403);
    const w = await admin.req("POST", `/api/admin/kb/proposals/${p.id}/withdraw`, { body: {}, headers: MCP });
    expect(proposalOf(w).status).toBe("withdrawn");
  });

  it("marks a proposal stale when its target changed, and revising brings it back", async () => {
    const b = await batch("Stale");
    const symbol = item.symbol === "Zz" ? "Zy" : "Zz";
    const p = proposalOf(await file(b, { op: "item.text", target: item.id, payload: { symbol } }));
    // Someone edits the field it replaces before approval.
    const other = await admin.req("PATCH", `/api/admin/items/${item.id}`, { body: { symbol: "Zx" } });
    expect(other.status).toBe(200);
    const res = KbApproveResponse.parse((await approve(b, [p])).json);
    expect(res.outcomes[0].status).toBe("stale");

    const revised = proposalOf(await admin.req("PATCH", `/api/admin/kb/proposals/${p.id}`, { body: { rationale: "Picked up the new symbol first." }, headers: MCP }));
    expect(revised).toMatchObject({ status: "open", revision: 2, expected: { symbol: "Zx" } });
    expect(KbApproveResponse.parse((await approve(b, [revised])).json).outcomes[0].status).toBe("applied");
  });

  it("evidence can cite a source added earlier in the batch; leaving that out fails it", async () => {
    const b = await batch("Evidence");
    const source = proposalOf(
      await file(b, {
        op: "source.add",
        target: code,
        payload: { code, kind: "encyclopedia", title: "Proposal test source", url: "https://example.test/p" },
      }),
    );
    const ev = proposalOf(
      await file(b, {
        op: "evidence.add",
        target: linkId,
        payload: { type: "process", stance: "supports", summary: `Proposal test evidence ${tag}.`, sources: [code] },
      }),
    );
    expect((await file(b, { op: "evidence.add", target: linkId, payload: { type: "process", stance: "supports", summary: `Unknown ${tag} source.`, sources: [`${code}-nope`] } }, 400)).json).toMatchObject({ error: "unknown_source" });

    await file(b, {
      op: "source.add",
      target: `${code}-lone`,
      payload: { code: `${code}-lone`, kind: "encyclopedia", title: "Uncited test source", url: "https://example.test/q" },
    });
    // T-0776: a proposal that lists a source as its own (here a link note)
    // uses it too, though no evidence cites it.
    const noted = proposalOf(await file(b, { op: "link.note", target: linkId, payload: { note: `Proposal test note ${tag}.` }, sources: [code] }));

    const view = KbBatchResponse.parse((await admin.get(`/api/admin/kb/batches/${b}`)).json);
    expect(view.sources[code]).toMatchObject({ proposed: true, url: "https://example.test/p" });
    // T-0753: evidence shows its link's two items; a source shows what cites it.
    const evView = view.proposals.find((x) => x.id === ev.id)!.view;
    expect(evView.ends).toMatchObject({ from: { name: expect.any(String) }, to: { name: expect.any(String) }, word: expect.any(String) });
    expect(evView.title).toBe(`${evView.ends!.from.name} ${evView.ends!.word} ${evView.ends!.to.name}`);
    const noteView = view.proposals.find((x) => x.id === noted.id)!.view;
    expect(view.proposals.find((x) => x.id === source.id)!.view.citedBy).toEqual([evView.title, `${noteView.title} (note)`]);
    expect(view.proposals.find((x) => x.id === source.id)!.view.detail).toMatch(/cited by 1 link, backs 1 proposal here$/);
    expect(view.proposals.find((x) => x.target === `${code}-lone`)!.view.citedBy).toEqual([]);

    // Approving the evidence alone: its source doesn't exist yet.
    expect(KbApproveResponse.parse((await approve(b, [ev])).json).outcomes[0].status).toBe("failed");

    const revised = proposalOf(await admin.req("PATCH", `/api/admin/kb/proposals/${ev.id}`, { body: { rationale: "Approve it with its source this time." }, headers: MCP }));
    const both = KbApproveResponse.parse((await approve(b, [source, revised])).json).outcomes;
    expect(both.map((o) => o.status)).toEqual(["applied", "applied"]);
    const ours = await admin.get(`/api/admin/links/${linkId}/evidence`);
    expect(ours.text).toContain(`Proposal test evidence ${tag}.`);
  });

  it("rejects with a note the agent can read", async () => {
    const b = await batch("Reject");
    const p = proposalOf(await file(b, { op: "item.text", target: item.id, payload: { fact: `Rejected ${tag}.` } }));
    const res = await admin.post(`/api/admin/kb/batches/${b}/reject`, { proposals: [p.id], note: "Not sourced well enough." });
    expect(res.status, res.text).toBe(200);
    const list = KbProposalListResponse.parse(
      (await admin.get("/api/admin/kb/proposals", { status: "rejected", batch: b }, MCP)).json,
    );
    expect(list.proposals[0]).toMatchObject({ id: p.id, status: "rejected", reviewNote: "Not sourced well enough." });
    // The app's History (T-0741): the same decision, described, with whether it can be reverted.
    const history = KbHistoryResponse.parse((await admin.get("/api/admin/kb/history", { limit: "200" })).json);
    const row = history.proposals.find((x) => x.id === p.id);
    expect(row).toMatchObject({ status: "rejected", reviewNote: "Not sourced well enough.", canRevert: false });
    expect(row!.view.title.length).toBeGreaterThan(0);
  });

  it("serves History and Audits to admins only (T-0741)", async () => {
    expect((await guest().get("/api/admin/kb/history")).status).toBe(401);
    expect((await guest().get("/api/admin/kb/audit-trends")).status).toBe(401);
    const trends = KbAuditTrendsResponse.parse((await admin.get("/api/admin/kb/audit-trends")).json);
    expect(trends.trends.length).toBeGreaterThan(0);
    for (const t of trends.trends) expect(t.total).toBe(Object.values(t.byCode).reduce((a, b) => a + b, 0));
  });
});
