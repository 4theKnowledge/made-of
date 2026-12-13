/**
 * Evidence and source admin routes (T-0683, KB MCP playbook G1): class N
 * writes that end no Combine run.
 */

import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/db/client";
import {
  EvidenceResponse,
  LinkEvidenceResponse,
  SourceResponse,
  SourceSearchResponse,
} from "@made-of/contract/admin-kb";
import { cleanup, guest, user, type Client } from "./harness";
import { makeAdmin } from "./db";

let admin: Client;
let linkId: string;
const tag = randomUUID().slice(0, 8);
const code = `src:contract-${tag}`;
const code2 = `src:contract-${tag}-b`;
const evidenceIds: string[] = [];

beforeAll(async () => {
  admin = await user("evidence-admin");
  await makeAdmin(admin);
  const [link] = await getDb()
    .select({ id: schema.links.id })
    .from(schema.links)
    .where(eq(schema.links.isCanary, false))
    .limit(1);
  linkId = link.id;
});

afterAll(async () => {
  const db = getDb();
  if (evidenceIds.length) await db.delete(schema.linkEvidence).where(inArray(schema.linkEvidence.id, evidenceIds));
  await db.delete(schema.sources).where(inArray(schema.sources.code, [code, code2]));
  await cleanup();
});

describe("evidence and sources", () => {
  it("refuses guests", async () => {
    expect((await guest().get(`/api/admin/links/${linkId}/evidence`)).status).toBe(401);
  });

  it("creates, finds and edits a source; never twice under one code", async () => {
    const made = await admin.post("/api/admin/sources", {
      code,
      kind: "encyclopedia",
      title: "Contract test source",
      url: "https://example.test/a",
    });
    expect(made.status, made.text).toBe(201);
    const { source } = SourceResponse.parse(made.json);

    expect((await admin.post("/api/admin/sources", { code, kind: "book", title: "Again", url: "https://example.test" })).status).toBe(409);
    expect((await admin.post("/api/admin/sources", { code: code2, kind: "book", title: "No url or authors" })).status).toBe(400);

    const found = SourceSearchResponse.parse((await admin.get("/api/admin/sources", { q: `contract-${tag}` })).json);
    expect(found.sources.map((s) => s.code)).toEqual([code]);

    const fixed = await admin.req("PATCH", `/api/admin/sources/${source.id}`, { body: { url: "https://example.test/b" } });
    expect(fixed.status, fixed.text).toBe(200);
    expect(SourceResponse.parse(fixed.json).source.url).toBe("https://example.test/b");
    expect((await admin.req("PATCH", `/api/admin/sources/${source.id}`, { body: { code: code2 } })).status).toBe(400);
  });

  it("adds and edits evidence on a link, ending no run", async () => {
    const made = await admin.post(`/api/admin/links/${linkId}/evidence`, {
      type: "process",
      stance: "supports",
      summary: "Contract test: the source says this link holds.",
      sources: [code],
    });
    expect(made.status, made.text).toBe(201);
    expect((made.json as { invalidatedRuns: number }).invalidatedRuns).toBe(0);
    const { evidence } = EvidenceResponse.parse(made.json);
    evidenceIds.push(evidence.id);
    expect(evidence.sources.map((s) => s.code)).toEqual([code]);

    const unknown = await admin.post(`/api/admin/links/${linkId}/evidence`, {
      type: "process",
      stance: "supports",
      summary: "Contract test: cites a source that doesn't exist.",
      sources: [`src:missing-${tag}`],
    });
    expect(unknown.status).toBe(400);

    await admin.post("/api/admin/sources", { code: code2, kind: "paper", title: "Second", authors: "Doe, J.", year: 2001 });
    const edited = await admin.req("PATCH", `/api/admin/evidence/${evidence.id}`, {
      body: { stance: "contradicts", sources: [code2, code] },
    });
    expect(edited.status, edited.text).toBe(200);
    const after = EvidenceResponse.parse(edited.json).evidence;
    expect(after.stance).toBe("contradicts");
    expect(after.sources.map((s) => s.code)).toEqual([code2, code]);

    const read = LinkEvidenceResponse.parse((await admin.get(`/api/admin/links/${linkId}/evidence`)).json);
    expect(read.link.id).toBe(linkId);
    expect(read.evidence.some((e) => e.id === evidence.id)).toBe(true);
  });

  it("refuses evidence on a canary link", async () => {
    const [canary] = await getDb()
      .select({ id: schema.links.id })
      .from(schema.links)
      .where(and(eq(schema.links.isCanary, true)))
      .limit(1);
    if (!canary) return;
    const res = await admin.post(`/api/admin/links/${canary.id}/evidence`, {
      type: "process",
      stance: "supports",
      summary: "Contract test: must be refused.",
      sources: [code],
    });
    expect(res.status).toBe(409);
  });
});
