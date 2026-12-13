/**
 * Admin API tokens for the KB MCP in production (T-0690, KB playbook 4.4).
 * A token is minted by a signed-in admin and shown once; it reaches only
 * the routes its scopes list (reads, audits, filing proposals), never
 * approving, rejecting or any other admin route; revoked, expired or
 * demoted, it stops working; its writes and the proposals it filed carry
 * its id into the audit log.
 */

import { randomUUID } from "node:crypto";
import { eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/db/client";
import {
  KbApproveResponse,
  KbProposalResponse,
  KbTokenCreateResponse,
  KbTokenListResponse,
  KbTokenMeResponse,
} from "@made-of/contract/admin-kb";
import { cleanup, guest, user, type Client } from "./harness";
import { makeAdmin } from "./db";

const tag = randomUUID().slice(0, 8);
const code = `src:token-${tag}`;
const MCP = { "x-made-of-client": "kb-mcp" };

let admin: Client;
let agent: Client;
const tokenIds: string[] = [];
const batchIds: string[] = [];

async function mint(body: Record<string, unknown>) {
  const res = await admin.req("POST", "/api/admin/kb/tokens", { body: { label: `contract ${tag}`, ...body } });
  expect(res.status, res.text).toBe(201);
  const out = KbTokenCreateResponse.parse(res.json);
  tokenIds.push(out.token.id);
  return out;
}

/** A request with the token and no cookie, as the MCP sends it. */
const withToken = (secret: string, method: string, path: string, body?: unknown) =>
  agent.req(method, path, { body, headers: { authorization: `Bearer ${secret}`, ...MCP }, cookies: false });

beforeAll(async () => {
  admin = await user(`token-admin-${tag}`);
  await makeAdmin(admin);
  agent = guest();
});

afterAll(async () => {
  const db = getDb();
  await db.delete(schema.sources).where(eq(schema.sources.code, code));
  if (batchIds.length) await db.delete(schema.kbProposalBatches).where(inArray(schema.kbProposalBatches.id, batchIds));
  await db.delete(schema.kbProposalBatches).where(like(schema.kbProposalBatches.title, `%${tag}%`));
  if (tokenIds.length) {
    await db.delete(schema.adminAudit).where(inArray(schema.adminAudit.tokenId, tokenIds));
    await db.delete(schema.adminTokens).where(inArray(schema.adminTokens.id, tokenIds));
  }
  await cleanup();
});

describe("admin tokens (T-0690)", () => {
  it("is minted by a signed-in admin, shown once, listed without its secret", async () => {
    const { token, secret } = await mint({});
    expect(secret).toMatch(/^mo_kb_[A-Za-z0-9_-]{43}$/);
    expect(token).toMatchObject({ state: "active", scopes: ["kb:read", "kb:audit"] });
    const days = (Date.parse(token.expiresAt) - Date.parse(token.createdAt)) / 86_400_000;
    expect(Math.round(days)).toBe(7);

    const list = await admin.get("/api/admin/kb/tokens");
    expect(list.status).toBe(200);
    expect(KbTokenListResponse.parse(list.json).tokens.some((t) => t.id === token.id)).toBe(true);
    expect(list.text).not.toContain(secret);
    expect(list.text).not.toMatch(/secretHash|secret_hash/);

    const [row] = await getDb().select().from(schema.adminTokens).where(eq(schema.adminTokens.id, token.id));
    expect(row.secretHash).not.toContain(secret);

    expect((await admin.req("POST", "/api/admin/kb/tokens", { body: { label: "too long", days: 31 } })).status).toBe(400);
    expect((await admin.req("POST", "/api/admin/kb/tokens", { body: { label: "bad scope", scopes: ["kb:approve"] } })).status).toBe(400);
    // A player can't mint one.
    const player = await user(`token-player-${tag}`);
    expect((await player.req("POST", "/api/admin/kb/tokens", { body: { label: "nope" } })).status).toBe(403);
  });

  it("a read token reads and audits, and nothing else", async () => {
    const { token, secret } = await mint({ scopes: ["kb:read", "kb:audit"] });

    const me = await withToken(secret, "GET", "/api/admin/kb/tokens/me");
    expect(me.status, me.text).toBe(200);
    expect(KbTokenMeResponse.parse(me.json).token).toMatchObject({ id: token.id, scopes: ["kb:read", "kb:audit"] });

    expect((await withToken(secret, "GET", "/api/admin/kb/items?q=water")).status).toBe(200);
    expect((await withToken(secret, "GET", "/api/admin/kb/audit/orphans")).status).toBe(200);
    expect((await withToken(secret, "GET", "/api/admin/kb/batches")).status).toBe(200);

    const file = await withToken(secret, "POST", "/api/admin/kb/batches", { title: `Read token ${tag}`, taskId: "T-0690", summary: "x" });
    expect(file.status).toBe(403);
    expect(file.json).toMatchObject({ error: "token_scope" });

    // History and Audits (T-0741) are for signed-in admins, not tokens.
    expect((await withToken(secret, "GET", "/api/admin/kb/history")).status).toBe(403);
    expect((await withToken(secret, "GET", "/api/admin/kb/audit-trends")).status).toBe(403);
  });

  it("a propose token files proposals but never approves, rejects or reaches other admin routes", async () => {
    const { token, secret } = await mint({ scopes: ["kb:read", "kb:propose"] });

    const b = await withToken(secret, "POST", "/api/admin/kb/batches", { title: `Token batch ${tag}`, taskId: "T-0690", summary: "contract test" });
    expect(b.status, b.text).toBe(201);
    const batchId = (b.json as { batch: { id: string } }).batch.id;
    batchIds.push(batchId);

    const filed = await withToken(secret, "POST", `/api/admin/kb/batches/${batchId}/proposals`, {
      op: "source.add",
      target: code,
      payload: { code, kind: "encyclopedia", title: "Token test source", url: "https://example.test/token" },
      rationale: "Contract test of admin tokens.",
    });
    expect(filed.status, filed.text).toBe(201);
    const proposal = KbProposalResponse.parse(filed.json).proposal;
    expect(proposal.client).toBe("kb-mcp");
    const [stored] = await getDb().select().from(schema.kbProposals).where(eq(schema.kbProposals.id, proposal.id));
    expect(stored.tokenId).toBe(token.id);

    // Filing was audit-logged with the token.
    const logged = await getDb().select().from(schema.adminAudit).where(eq(schema.adminAudit.tokenId, token.id));
    expect(logged.some((r) => r.method === "POST" && r.path === `/api/admin/kb/batches/${batchId}/proposals` && r.client === "kb-mcp")).toBe(true);

    // Never decides.
    const pick = { proposals: [{ id: proposal.id, revision: proposal.revision }] };
    const approve = await withToken(secret, "POST", `/api/admin/kb/batches/${batchId}/approve`, pick);
    expect(approve.status).toBe(403);
    expect(approve.json).toMatchObject({ error: "token_scope" });
    expect((await withToken(secret, "POST", `/api/admin/kb/batches/${batchId}/reject`, { proposals: [proposal.id], note: "no" })).status).toBe(403);
    expect((await withToken(secret, "POST", `/api/admin/kb/proposals/${proposal.id}/revert`)).status).toBe(403);

    // Nor any other admin route: KB writes, tokens, feedback, deletes.
    expect((await withToken(secret, "POST", "/api/admin/sources", { code: `${code}-x`, kind: "encyclopedia", title: "x" })).status).toBe(403);
    expect((await withToken(secret, "POST", "/api/admin/kb/tokens", { label: "escalate", scopes: ["kb:propose"] })).status).toBe(403);
    expect((await withToken(secret, "GET", "/api/admin/kb/tokens")).status).toBe(403);
    expect((await withToken(secret, "GET", "/api/admin/feedback")).status).toBe(403);
    expect((await withToken(secret, "DELETE", "/api/admin/kinds/element")).status).toBe(403);
    expect((await withToken(secret, "GET", "/api/admin/audit")).status).toBe(403);

    // A signed-in admin approves; the applied change names the token that filed it.
    const ok = await admin.req("POST", `/api/admin/kb/batches/${batchId}/approve`, { body: pick });
    expect(ok.status, ok.text).toBe(200);
    expect(KbApproveResponse.parse(ok.json).outcomes[0].status).toBe("applied");
    const [applied] = await getDb().select().from(schema.adminAudit).where(eq(schema.adminAudit.proposalId, proposal.id));
    expect(applied).toMatchObject({ client: "kb-proposal", tokenId: token.id });
    const audit = await admin.get("/api/admin/audit");
    expect(audit.text).toContain(`contract ${tag}`);
  });

  it("stops working when revoked, expired, its owner demoted, or malformed", async () => {
    const revoked = await mint({});
    expect((await withToken(revoked.secret, "GET", "/api/admin/kb/tokens/me")).status).toBe(200);
    const r = await admin.req("POST", `/api/admin/kb/tokens/${revoked.token.id}/revoke`);
    expect(r.status, r.text).toBe(200);
    expect((r.json as { token: { state: string } }).token.state).toBe("revoked");
    const after = await withToken(revoked.secret, "GET", "/api/admin/kb/tokens/me");
    expect(after.status).toBe(401);
    expect(after.json).toMatchObject({ error: "invalid_token" });

    const expired = await mint({});
    await getDb().update(schema.adminTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.adminTokens.id, expired.token.id));
    expect((await withToken(expired.secret, "GET", "/api/admin/kb/tokens/me")).status).toBe(401);

    expect((await withToken("mo_kb_" + "A".repeat(43), "GET", "/api/admin/kb/tokens/me")).status).toBe(401);
    const short = await agent.req("GET", "/api/admin/kb/tokens/me", { headers: { authorization: "Bearer mo_kb_short" }, cookies: false });
    expect(short.status).toBe(401);

    // Demoted owner: the token goes with the role.
    const live = await mint({});
    await getDb().update(schema.authUser).set({ role: "user" }).where(eq(schema.authUser.email, admin.email!));
    try {
      const demoted = await withToken(live.secret, "GET", "/api/admin/kb/tokens/me");
      expect(demoted.status).toBe(403);
      expect(demoted.json).toMatchObject({ error: "forbidden" });
    } finally {
      await makeAdmin(admin);
    }
  });

  it("a token never mixes with a cookie: a bearer is judged alone", async () => {
    // The admin's own cookie plus a revoked token is refused, not let in on the cookie.
    const { token, secret } = await mint({});
    await admin.req("POST", `/api/admin/kb/tokens/${token.id}/revoke`);
    const res = await admin.req("GET", "/api/admin/kb/batches", { headers: { authorization: `Bearer ${secret}` } });
    expect(res.status).toBe(401);
  });
});
