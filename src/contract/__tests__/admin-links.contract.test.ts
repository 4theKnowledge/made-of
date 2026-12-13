/**
 * Admin link edits and Combine runs (T-0632, T-0685). Combine only reads
 * recipe-scoped links, so creating or deleting an item-level link, or
 * changing a link's confidence or canary flag, must not end a player's run.
 */

import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/db/client";
import { cleanup, user, type Client } from "./harness";
import { makeAdmin } from "./db";

let admin: Client;
let player: Client;
let runId: string;
let pair: [string, string];
const links: string[] = [];

beforeAll(async () => {
  admin = await user("links-admin");
  await makeAdmin(admin);
  player = await user("links-player");
  const start = await player.post("/api/combine/runs/start", { mode: "endless", theme: "everything" });
  expect(start.status).toBe(200);
  runId = (start.json as { runId: string }).runId;

  // Two live members of the run's theme.
  const members = await getDb()
    .select({ id: schema.items.id })
    .from(schema.itemCombineThemes)
    .innerJoin(schema.items, eq(schema.items.id, schema.itemCombineThemes.itemId))
    .where(and(eq(schema.itemCombineThemes.themeCode, "everything"), eq(schema.items.status, "live")))
    .limit(2);
  expect(members.length).toBe(2);
  pair = [members[0].id, members[1].id];
});

afterAll(async () => {
  if (links.length) await getDb().delete(schema.links).where(inArray(schema.links.id, links));
  await getDb().delete(schema.combineRuns).where(eq(schema.combineRuns.id, runId));
  await cleanup();
});

async function runStatus(): Promise<string | undefined> {
  const [row] = await getDb()
    .select({ status: schema.combineRuns.status })
    .from(schema.combineRuns)
    .where(eq(schema.combineRuns.id, runId));
  return row?.status;
}

describe("admin link edits that don't touch Combine", () => {
  it("an item-level link's create, edits and delete leave runs alone", async () => {
    const made = await admin.post("/api/admin/links", {
      type: "n",
      itemId: pair[0],
      targetItemId: pair[1],
      confidence: "established",
      note: "contract test (T-0632)",
    });
    expect(made.status).toBe(201);
    const { link, invalidatedRuns } = made.json as { link: { id: string }; invalidatedRuns: number };
    links.push(link.id);
    expect(invalidatedRuns).toBe(0);

    for (const patch of [{ confidence: "debated" }, { isCanary: true }, { isCanary: false }, { note: "edited" }]) {
      const res = await admin.req("PATCH", `/api/admin/links/${link.id}`, { body: patch });
      expect(res.status, `${JSON.stringify(patch)}: ${res.text}`).toBe(200);
      expect((res.json as { invalidatedRuns: number }).invalidatedRuns).toBe(0);
    }

    const del = await admin.req("DELETE", `/api/admin/links/${link.id}`, {});
    expect(del.status).toBe(200);
    expect((del.json as { invalidatedRuns: number }).invalidatedRuns).toBe(0);
    links.pop();

    expect(await runStatus()).toBe("active");
  });
});
