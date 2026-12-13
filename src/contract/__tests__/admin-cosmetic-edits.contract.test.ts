/**
 * Cosmetic admin edits reach players without ending runs (T-0693, KB MCP
 * playbook G9, G10): an item's fact shows on its page straight away, and a
 * theme pictogram goes through the sanitiser like item and kind ones.
 */

import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/db/client";
import { cleanup, user, type Client } from "./harness";
import { makeAdmin } from "./db";

let admin: Client;
let item: { id: string; slug: string; fact: string };

beforeAll(async () => {
  admin = await user("cosmetic-admin");
  await makeAdmin(admin);
  const [row] = await getDb()
    .select({ id: schema.items.id, slug: schema.items.slug, fact: schema.items.fact })
    .from(schema.items)
    .where(and(eq(schema.items.status, "live"), eq(schema.items.isCanary, false)))
    .limit(1);
  item = row;
});

afterAll(async () => {
  await getDb().update(schema.items).set({ fact: item.fact }).where(eq(schema.items.id, item.id));
  await admin.req("PATCH", `/api/admin/items/${item.id}`, { body: { fact: item.fact } });
  await cleanup();
});

describe("cosmetic admin edits", () => {
  it("a fact edit shows on the item page at once and ends no run", async () => {
    const fact = `Contract test fact ${randomUUID().slice(0, 8)}.`;
    const res = await admin.req("PATCH", `/api/admin/items/${item.id}`, { body: { fact } });
    expect(res.status, res.text).toBe(200);
    expect((res.json as { invalidatedRuns: number }).invalidatedRuns).toBe(0);
    const page = await admin.get(`/i/${item.slug}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain(fact);
  });

  it("refuses a theme pictogram the sanitiser rejects", async () => {
    const res = await admin.req("PATCH", "/api/admin/combine-themes/everything", {
      body: { pictogram: '<script>alert(1)</script><circle class="b" cx="16" cy="16" r="8"/>' },
    });
    expect(res.status).toBe(400);
    expect((res.json as { error: string }).error).toBe("bad_pictogram");
  });
});
