/**
 * Deleting an item while another draft sits unlinked (T-0606). The graph
 * audit used to refuse any shape-changing write while the graph had an
 * orphan anywhere, so two fresh drafts blocked each other's delete. Now
 * only problems the write itself introduces are refused.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { cleanup, user, type Client } from "./harness";
import { makeAdmin } from "./db";

let admin: Client;
const made: string[] = [];

beforeAll(async () => {
  admin = await user("item-delete-admin");
  await makeAdmin(admin);
});

afterAll(async () => {
  if (made.length) await getDb().delete(schema.items).where(inArray(schema.items.id, made));
  await cleanup();
});

describe("admin item delete", () => {
  it("deletes a fresh draft while another unlinked draft exists", async () => {
    const [kind] = await getDb().select({ code: schema.kinds.code }).from(schema.kinds).limit(1);
    const tag = Math.random().toString(36).slice(2, 8);
    for (const name of [`t0606 draft a ${tag}`, `t0606 draft b ${tag}`]) {
      const res = await admin.post("/api/admin/items", { name, tier: "M", kind: kind.code });
      expect(res.status).toBe(201);
      made.push((res.json as { id: string }).id);
    }
    const del = await admin.req("DELETE", `/api/admin/items/${made[0]}`, {});
    expect(del.status).toBe(200);
    made.shift();
  });
});
