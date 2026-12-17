import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/db/client";
import { cleanup, expectContract, expectError, guest, user, type Client } from "./harness";

/*
 * Forge progress (T-0828). `progress.user_id` has no FK, so afterAll removes
 * the forge rows this file's users made before `cleanup()` deletes them.
 */

const touched = new Set<string>();

async function idOf(c: Client): Promise<string> {
  const [row] = await getDb().select({ id: schema.authUser.id }).from(schema.authUser).where(eq(schema.authUser.email, c.email!));
  touched.add(row.id);
  return row.id;
}

afterAll(async () => {
  if (touched.size) {
    await getDb()
      .delete(schema.progress)
      .where(and(eq(schema.progress.kind, "forge"), inArray(schema.progress.userId, [...touched])));
  }
  await cleanup();
});

const sorted = (levels: { level: string; stars: number }[]) => [...levels].sort((a, b) => a.level.localeCompare(b.level));

describe("Forge progress", () => {
  it("needs sign-in", async () => {
    expectError(await guest().get("/api/forge/progress"), 401);
    expectError(await guest().post("/api/forge/progress", { wins: [{ level: "pottery", stars: 1 }] }), 401);
  });

  it("records wins and keeps the best per level, for the caller only", async () => {
    const a = await user("forge-a");
    const b = await user("forge-b");
    const ua = await idOf(a);
    await idOf(b);
    expect(expectContract("GET /api/forge/progress", await a.get("/api/forge/progress"))).toEqual({ levels: [] });

    const first = expectContract(
      "POST /api/forge/progress",
      await a.post("/api/forge/progress", { wins: [{ level: "pottery", stars: 2 }, { level: "gloves", stars: 1 }] }),
    );
    expect(sorted(first.levels)).toEqual([
      { level: "gloves", stars: 1 },
      { level: "pottery", stars: 2 },
    ]);
    // A worse result changes nothing and adds no row; a better one wins.
    await a.post("/api/forge/progress", { wins: [{ level: "pottery", stars: 1 }] });
    await a.post("/api/forge/progress", { wins: [{ level: "gloves", stars: 3 }] });
    const got = expectContract("GET /api/forge/progress", await a.get("/api/forge/progress"));
    expect(sorted(got.levels)).toEqual([
      { level: "gloves", stars: 3 },
      { level: "pottery", stars: 2 },
    ]);
    const rows = await getDb()
      .select({ ref: schema.progress.ref })
      .from(schema.progress)
      .where(and(eq(schema.progress.userId, ua), eq(schema.progress.kind, "forge")));
    expect(rows).toHaveLength(3);
    expect(expectContract("GET /api/forge/progress", await b.get("/api/forge/progress"))).toEqual({ levels: [] });
  });

  it("refuses unknown levels and stars outside 1 to 3", async () => {
    const a = await user("forge-bad");
    await idOf(a);
    expectError(await a.post("/api/forge/progress", { wins: [{ level: "no-such-level", stars: 1 }] }), 400);
    expectError(await a.post("/api/forge/progress", { wins: [{ level: "pottery", stars: 4 }] }), 400);
    expectError(await a.post("/api/forge/progress", { wins: [{ level: "pottery", stars: 0 }] }), 400);
    expectError(await a.post("/api/forge/progress", { wins: [] }), 400);
    expectError(await a.post("/api/forge/progress", {}), 400);
  });
});
