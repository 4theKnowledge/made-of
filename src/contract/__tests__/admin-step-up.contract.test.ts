/**
 * Admin step-up and audit log over HTTP (T-0603, runbook Phase 4b steps 2
 * and 3). An app admin write (`x-made-of-client: app`) is refused until the
 * session steps up; the web's isn't. Every write lands in the audit log with
 * its outcome. The write used is a banner create with no text: the handler
 * answers 400 without changing anything.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { AdminAuditList, AdminStepUp } from "@made-of/contract/admin-audit";
import { getDb, schema } from "@/db/client";
import { cleanup, user, type Client } from "./harness";
import { makeAdmin } from "./db";

const APP = { "x-made-of-client": "app" };
let admin: Client;
let adminId: string;

beforeAll(async () => {
  admin = await user("step-up-admin");
  await makeAdmin(admin);
  const [row] = await getDb().select({ id: schema.authUser.id }).from(schema.authUser).where(eq(schema.authUser.email, admin.email!));
  adminId = row.id;
});

afterAll(async () => {
  await getDb().delete(schema.adminAudit).where(eq(schema.adminAudit.userId, adminId));
  await cleanup();
});

describe("admin step-up and audit", () => {
  it("app writes need a step-up; web writes and reads don't; all writes are logged", async () => {
    const refused = await admin.post("/api/admin/banners", {}, APP);
    expect(refused.status).toBe(403);
    expect(refused.json).toEqual({ error: "step_up_required" });

    // The short admin session (T-0607): app reads need a step-up too; the web's don't.
    const readRefused = await admin.get("/api/admin/banners", undefined, APP);
    expect(readRefused.status).toBe(403);
    expect(readRefused.json).toEqual({ error: "step_up_required" });
    expect((await admin.get("/api/admin/banners")).status).toBe(200);
    expect((await admin.post("/api/admin/banners", {})).status).toBe(400);

    const up = await admin.post("/api/admin/step-up", {}, APP);
    expect(up.status).toBe(200);
    const { expiresAt } = AdminStepUp.response.parse(up.json);
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(4 * 60_000);

    expect((await admin.post("/api/admin/banners", {}, APP)).status).toBe(400);
    expect((await admin.get("/api/admin/banners", undefined, APP)).status).toBe(200);

    const res = await admin.get("/api/admin/audit", { limit: "200" });
    expect(res.status).toBe(200);
    const list = AdminAuditList.response.parse(res.json);
    const mine = list.entries.filter((e) => e.userId === adminId).reverse();
    expect(mine.map((e) => [e.method, e.path, e.status])).toEqual([
      ["POST", "/api/admin/banners", 403],
      ["POST", "/api/admin/banners", 400],
      ["POST", "/api/admin/step-up", 200],
      ["POST", "/api/admin/banners", 400],
    ]);
    expect(mine[0].userEmail).toBe(admin.email);
  });

  it("pages newest first by id", async () => {
    const first = AdminAuditList.response.parse((await admin.get("/api/admin/audit", { limit: "1" })).json);
    expect(first.entries).toHaveLength(1);
    expect(first.nextBefore).toBe(first.entries[0].id);
    const next = AdminAuditList.response.parse(
      (await admin.get("/api/admin/audit", { limit: "1", before: String(first.nextBefore) })).json,
    );
    expect(next.entries[0].id).toBeLessThan(first.entries[0].id);
    expect((await admin.get("/api/admin/audit", { before: "x" })).status).toBe(400);
  });
});
