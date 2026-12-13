/**
 * Bulk apply ends Combine runs only in the themes it changed (T-0631). A
 * pack that adds an item-level link with evidence and a new source changes
 * no play, so it ends no run.
 */

import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/db/client";
import { cleanup, user, type Client } from "./harness";
import { makeAdmin } from "./db";

let admin: Client;
let runId: string;
type Item = { id: string; name: string; tier: string; kind: string };
let a: Item;
let b: Item;
const sourceCode = `src:contract-${randomUUID().slice(0, 8)}`;

beforeAll(async () => {
  admin = await user("bulk-admin");
  await makeAdmin(admin);
  const player = await user("bulk-player");
  const start = await player.post("/api/combine/runs/start", { mode: "endless", theme: "everything" });
  expect(start.status).toBe(200);
  runId = (start.json as { runId: string }).runId;

  const rows = await getDb()
    .select({ id: schema.items.id, name: schema.items.name, tier: schema.items.tier, kind: schema.items.kind })
    .from(schema.itemCombineThemes)
    .innerJoin(schema.items, eq(schema.items.id, schema.itemCombineThemes.itemId))
    .where(and(eq(schema.itemCombineThemes.themeCode, "everything"), eq(schema.items.status, "live")))
    .limit(2);
  [a, b] = rows;
  // The pack adds a → b (s); afterAll deletes it, so it must be new.
  const before = await getDb()
    .select({ id: schema.links.id })
    .from(schema.links)
    .where(and(eq(schema.links.itemId, a.id), eq(schema.links.targetItemId, b.id), eq(schema.links.type, "s")));
  expect(before, "no a → b source link yet").toEqual([]);
});

afterAll(async () => {
  const db = getDb();
  await db
    .delete(schema.links)
    .where(and(eq(schema.links.itemId, a.id), eq(schema.links.targetItemId, b.id), eq(schema.links.type, "s")));
  await db.delete(schema.sources).where(eq(schema.sources.code, sourceCode));
  await db.delete(schema.combineRuns).where(eq(schema.combineRuns.id, runId));
  await cleanup();
});

describe("bulk apply", () => {
  it("an evidence-and-item-link pack ends no run", async () => {
    const pack = {
      items: [{ name: a.name, tier: a.tier, kind: a.kind, linksS: [b.name] }],
      evidenceLinks: [
        {
          ids: [`${a.name}<s<${b.name}`],
          confidence: "established",
          evidence: [{ type: "encyclopedia", stance: "supports", summary: "contract test", sources: [sourceCode] }],
        },
      ],
      sources: { [sourceCode]: { kind: "encyclopedia", title: "Contract test source", url: "https://example.test" } },
    };
    const res = await admin.post("/api/admin/bulk/apply", { pack, decisions: { [a.name]: "merge" } });
    expect(res.status, res.text).toBe(200);
    const body = res.json as { ok: boolean; invalidatedRuns: number; playItemIds: string[]; stats: { evidenceInserted: number } };
    expect(body.ok).toBe(true);
    expect(body.stats.evidenceInserted).toBe(1);
    expect(body.playItemIds).toEqual([]);
    expect(body.invalidatedRuns).toBe(0);

    const [run] = await getDb()
      .select({ status: schema.combineRuns.status })
      .from(schema.combineRuns)
      .where(eq(schema.combineRuns.id, runId));
    expect(run.status).toBe("active");
  });
});
