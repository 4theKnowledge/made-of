import { describe, expect, it } from "vitest";
import { is } from "drizzle-orm";
import { PgDialect, PgTable, getTableConfig } from "drizzle-orm/pg-core";
import * as schema from "@/db/schema";
import {
  ACTIVITY_SOURCES,
  IDLE_MONTHS,
  NOT_ACTIVITY,
  hasPurchase,
  idleCutoff,
  isCleanupCandidate,
  lastActiveAt,
  type AccountFacts,
} from "./anon-cleanup-rules";
import { candidateWhere } from "./anon-cleanup";

// Importing the job builds no pool until a query runs.
process.env.DATABASE_URL ??= "postgres://unused:unused@127.0.0.1:1/unused";

const NOW = new Date("2026-12-11T12:00:00Z");
const CUTOFF = idleCutoff(NOW);
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

const anon = (over: Partial<AccountFacts> = {}): AccountFacts => ({
  isAnonymous: true,
  tier: "free",
  hasSubscription: false,
  activity: [ago(800), ago(800)],
  ...over,
});

describe("idleCutoff", () => {
  it("is twelve calendar months back", () => {
    expect(IDLE_MONTHS).toBe(12);
    expect(CUTOFF.toISOString()).toBe("2025-12-11T12:00:00.000Z");
  });
});

describe("isCleanupCandidate (T-0589)", () => {
  it("idle vs recent: deletes only when every activity is before the cutoff", () => {
    expect(isCleanupCandidate(anon(), CUTOFF)).toBe(true);
    expect(isCleanupCandidate(anon({ activity: [ago(800), ago(366), null] }), CUTOFF)).toBe(true);
    // One recent row anywhere keeps the account.
    expect(isCleanupCandidate(anon({ activity: [ago(800), ago(30)] }), CUTOFF)).toBe(false);
    expect(isCleanupCandidate(anon({ activity: [ago(800), ago(364)] }), CUTOFF)).toBe(false);
    // Activity exactly at the cutoff is not idle.
    expect(isCleanupCandidate(anon({ activity: [CUTOFF] }), CUTOFF)).toBe(false);
  });

  it("purchase vs none: a paid tier or any subscription keeps it", () => {
    expect(hasPurchase({ tier: "free", hasSubscription: false })).toBe(false);
    expect(isCleanupCandidate(anon({ tier: "pro" }), CUTOFF)).toBe(false);
    expect(isCleanupCandidate(anon({ hasSubscription: true }), CUTOFF)).toBe(false);
  });

  it("never touches a non-anonymous account, however idle", () => {
    expect(isCleanupCandidate(anon({ isAnonymous: false }), CUTOFF)).toBe(false);
    expect(isCleanupCandidate(anon({ isAnonymous: false, activity: [ago(5000)] }), CUTOFF)).toBe(false);
  });

  it("lastActiveAt ignores missing timestamps", () => {
    expect(lastActiveAt([null, undefined])).toBeNull();
    expect(lastActiveAt([ago(10), null, ago(5), ago(20)])).toEqual(ago(5));
  });
});

/** Every table in the schema, by SQL name. */
const tables = (Object.values(schema) as unknown[])
  .filter((v): v is PgTable => is(v, PgTable))
  .map((t) => getTableConfig(t));

describe("activity sources match the schema", () => {
  it("every table tied to a user is an activity source or listed as not activity", () => {
    const covered = new Set([...ACTIVITY_SOURCES.map((s) => s.table), ...Object.keys(NOT_ACTIVITY)]);
    const userTied = tables
      .filter((t) => t.name !== "user")
      .filter(
        (t) =>
          t.columns.some((c) => c.name === "user_id" || c.name === "owner_id") ||
          t.foreignKeys.some((fk) => getTableConfig(fk.reference().foreignTable).name === "user"),
      )
      .map((t) => t.name);
    expect(userTied.length).toBeGreaterThan(8);
    expect(userTied.filter((n) => !covered.has(n)), "add to ACTIVITY_SOURCES or NOT_ACTIVITY").toEqual([]);
  });

  it("every source names real columns", () => {
    for (const src of ACTIVITY_SOURCES) {
      const t = tables.find((x) => x.name === src.table);
      expect(t, src.table).toBeDefined();
      const cols = new Set(t!.columns.map((c) => c.name));
      for (const c of [src.userColumn, ...src.timeColumns]) expect(cols.has(c), `${src.table}.${c}`).toBe(true);
    }
  });
});

describe("candidateWhere (the selection query)", () => {
  const q = new PgDialect().sqlToQuery(candidateWhere(CUTOFF));

  it("selects anonymous, free, unsubscribed accounts only", () => {
    expect(q.sql).toMatch(/^u\.is_anonymous = true\b/);
    expect(q.sql).toContain("u.tier = 'free'");
    expect(q.sql).toContain("NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id)");
  });

  it("requires the user row and every activity source to be older than the cutoff", () => {
    expect(q.sql).toMatch(/u\.created_at < \$\d+::timestamptz/);
    expect(q.sql).toMatch(/u\.updated_at < \$\d+::timestamptz/);
    for (const src of ACTIVITY_SOURCES) {
      expect(q.sql).toContain(`NOT EXISTS (SELECT 1 FROM "${src.table}" x WHERE x."${src.userColumn}" = u.id`);
      for (const c of src.timeColumns) expect(q.sql).toContain(`x."${c}" >= $`);
    }
    expect(q.sql).toContain("AND (owner_kind = 'user')");
    expect(new Set(q.params)).toEqual(new Set([CUTOFF.toISOString()]));
  });
});
