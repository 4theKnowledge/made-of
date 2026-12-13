/**
 * Admin-created items get the UUIDv5 of their slug, like seeded items
 * (T-0684): a reseed keys on that id, and random ids are what the T-0365
 * prune once wiped.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { itemIdForSlug } from "@/data/rows";
import { cleanup, user, type Client } from "./harness";
import { makeAdmin } from "./db";

let admin: Client;
const made: string[] = [];

beforeAll(async () => {
  admin = await user("item-ids-admin");
  await makeAdmin(admin);
});

afterAll(async () => {
  if (made.length) await getDb().delete(schema.items).where(inArray(schema.items.id, made));
  await cleanup();
});

describe("admin item create", () => {
  it("mints the slug's UUIDv5 and refuses a second item with that slug", async () => {
    const [kind] = await getDb().select({ code: schema.kinds.code }).from(schema.kinds).limit(1);
    const name = `t0684 draft ${Math.random().toString(36).slice(2, 8)}`;
    const res = await admin.post("/api/admin/items", { name, tier: "M", kind: kind.code });
    expect(res.status).toBe(201);
    const { id, slug } = res.json as { id: string; slug: string };
    made.push(id);
    expect(id).toBe(itemIdForSlug(slug));

    const again = await admin.post("/api/admin/items", { name, tier: "M", kind: kind.code });
    expect(again.status).toBe(409);
  });
});
