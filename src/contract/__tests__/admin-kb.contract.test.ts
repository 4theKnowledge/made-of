/**
 * The KB MCP's read endpoints (T-0687): item search, one item, theme
 * summary and every audit answer in their contract shapes, and refuse
 * guests.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  KbAuditName,
  KbAuditResponse,
  KbItemResponse,
  KbItemSearchResponse,
  KbThemeSummaryResponse,
} from "@made-of/contract/admin-kb";
import { cleanup, guest, user, type Client } from "./harness";
import { makeAdmin } from "./db";

let admin: Client;

beforeAll(async () => {
  admin = await user("kb-admin");
  await makeAdmin(admin);
});
afterAll(cleanup);

describe("KB read endpoints", () => {
  it("refuse guests", async () => {
    expect((await guest().get("/api/admin/kb/items")).status).toBe(401);
    expect((await guest().get("/api/admin/kb/audit/evidence")).status).toBe(401);
  });

  it("search items and read one", async () => {
    const page = KbItemSearchResponse.parse((await admin.get("/api/admin/kb/items", { status: "live", limit: "2" })).json);
    expect(page.items.length).toBe(2);
    expect(page.cursor).toBe(page.items[1].name);
    const next = KbItemSearchResponse.parse(
      (await admin.get("/api/admin/kb/items", { status: "live", limit: "2", cursor: page.cursor! })).json,
    );
    expect(next.items[0].name > page.items[1].name).toBe(true);

    const one = await admin.get("/api/admin/kb/item", { slug: page.items[0].slug });
    expect(one.status, one.text).toBe(200);
    expect(KbItemResponse.parse(one.json).item.id).toBe(page.items[0].id);
    expect((await admin.get("/api/admin/kb/item", { slug: "no-such-item-xyz" })).status).toBe(404);
  });

  it("summarise themes", async () => {
    const res = KbThemeSummaryResponse.parse((await admin.get("/api/admin/kb/theme-summary", { theme: "everything" })).json);
    expect(res.themes.map((t) => t.theme)).toEqual(["everything"]);
  });

  it("run every audit, paged", async () => {
    for (const name of KbAuditName.options) {
      const res = await admin.get(`/api/admin/kb/audit/${name}`, { limit: "5" });
      expect(res.status, `${name}: ${res.text.slice(0, 200)}`).toBe(200);
      const body = KbAuditResponse.parse(res.json);
      expect(body.findings.length).toBeLessThanOrEqual(5);
      expect(body.cursor === null).toBe(body.total <= 5);
    }
    expect((await admin.get("/api/admin/kb/audit/nope")).status).toBe(404);
  });
});
