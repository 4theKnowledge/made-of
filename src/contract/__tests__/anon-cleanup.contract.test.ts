/**
 * The anonymous-account clean-up's admin trigger, dry run (T-0589). Seeds
 * accounts straight into the database with their activity backdated, calls
 * POST /api/admin/accounts/anon-cleanup, and checks the real selection SQL
 * picked exactly the idle, unpaid anonymous one and deleted nothing. Never
 * calls the live mode: dev data isn't this test's to delete.
 */

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { cleanup, guest, user, type Client, type Res } from "./harness";
import { makeAdmin } from "./db";

const ROUTE = "/api/admin/accounts/anon-cleanup";
const RUN = randomUUID().slice(0, 8);
const LONG_AGO = new Date(Date.now() - 800 * 86_400_000);

/** One seeded account per case; ids are fresh per run. */
const ids = {
  idle: `contract-anon-idle-${RUN}`,
  recentScore: `contract-anon-recent-${RUN}`,
  recentSession: `contract-anon-session-${RUN}`,
  subscribed: `contract-anon-sub-${RUN}`,
  paidTier: `contract-anon-tier-${RUN}`,
  fullAccount: `contract-full-idle-${RUN}`,
};
const progressId = `contract-anon-progress-${RUN}`;
const sessionId = `contract-anon-session-${RUN}`;

let admin: Client;

beforeAll(async () => {
  const db = getDb();
  const row = (id: string, over: Partial<typeof schema.authUser.$inferInsert> = {}) => ({
    id,
    email: `${id}@example.test`,
    isAnonymous: true,
    createdAt: LONG_AGO,
    updatedAt: LONG_AGO,
    ...over,
  });
  await db.insert(schema.authUser).values([
    row(ids.idle),
    row(ids.recentScore),
    row(ids.recentSession),
    row(ids.subscribed),
    row(ids.paidTier, { tier: "pro" }),
    row(ids.fullAccount, { isAnonymous: false }),
  ]);
  await db.insert(schema.progress).values({ id: progressId, userId: ids.recentScore, kind: "contract-test", ref: RUN });
  await db.insert(schema.authSession).values({
    id: sessionId,
    token: `contract-anon-token-${RUN}`,
    userId: ids.recentSession,
    expiresAt: new Date(Date.now() + 86_400_000),
    createdAt: LONG_AGO,
    updatedAt: new Date(),
  });
  await db.insert(schema.subscriptions).values({
    userId: ids.subscribed,
    stripeCustomerId: `cus_contract_${RUN}`,
    plan: "pro",
    status: "canceled",
  });

  admin = await user("anon-cleanup-admin");
  await makeAdmin(admin);
});

afterAll(async () => {
  const db = getDb();
  await db.delete(schema.progress).where(inArray(schema.progress.id, [progressId]));
  await db.delete(schema.subscriptions).where(inArray(schema.subscriptions.userId, [ids.subscribed]));
  await db.delete(schema.authUser).where(inArray(schema.authUser.id, Object.values(ids)));
  await cleanup();
});

/** The dry run; retried once if another run held the lock. */
async function dryRun(): Promise<Res> {
  let res = await admin.post(ROUTE);
  if ((res.json as { skipped?: string } | undefined)?.skipped === "locked") res = await admin.post(ROUTE);
  return res;
}

describe("POST /api/admin/accounts/anon-cleanup (dry run)", () => {
  it("is admin only", async () => {
    expect((await guest().post(ROUTE)).status).toBe(401);
  });

  it("selects only idle anonymous accounts with no purchase, and deletes nothing", async () => {
    const res = await dryRun();
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    const body = res.json as {
      ok: boolean;
      mode: string;
      skipped?: string;
      cutoff: string;
      candidates: number;
      deleted: number;
      sample: string[];
    };
    expect(body).toMatchObject({ ok: true, mode: "dry_run", deleted: 0 });
    expect(body.skipped).toBeUndefined();
    expect(Date.parse(body.cutoff)).toBeLessThan(Date.now() - 360 * 86_400_000);
    expect(body.candidates).toBeGreaterThanOrEqual(1);

    expect(body.sample, "idle anonymous, no purchase").toContain(ids.idle);
    expect(body.sample, "recent score").not.toContain(ids.recentScore);
    expect(body.sample, "recent session").not.toContain(ids.recentSession);
    expect(body.sample, "has a subscription").not.toContain(ids.subscribed);
    expect(body.sample, "paid tier").not.toContain(ids.paidTier);
    expect(body.sample, "not anonymous").not.toContain(ids.fullAccount);
    // Ids only, never emails.
    expect(res.text).not.toMatch(/@example\.test/);

    const left = await getDb()
      .select({ id: schema.authUser.id })
      .from(schema.authUser)
      .where(inArray(schema.authUser.id, Object.values(ids)));
    expect(left).toHaveLength(Object.keys(ids).length);
  });
});
