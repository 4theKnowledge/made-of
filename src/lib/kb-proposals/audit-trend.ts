/**
 * Audit totals with the change over a week, for the /admin/kb cockpit
 * (T-0689, KB playbook 5.6). Each view records today's totals in
 * `kb_audit_counts` (one row per audit per day, content counts only), and
 * compares with the latest day at least a week back.
 */

import { and, desc, eq, lte } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { AUDIT_NAMES, runAudit, type AuditName } from "@/lib/kb-audit/audits";
import { loadAuditInput } from "@/lib/kb-audit/load";

export interface AuditTrend {
  audit: AuditName;
  total: number;
  byCode: Record<string, number>;
  /** The total on `weekAgoDay`, or null with no record that old yet. */
  weekAgo: number | null;
  weekAgoDay: string | null;
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

export async function auditTrends(now = new Date()): Promise<AuditTrend[]> {
  const db = getDb();
  const input = await loadAuditInput();
  const today = dayKey(now);
  const cutoff = dayKey(new Date(now.getTime() - 7 * 86_400_000));
  const out: AuditTrend[] = [];
  for (const audit of AUDIT_NAMES) {
    const { findings } = runAudit(audit, input);
    const byCode: Record<string, number> = {};
    for (const f of findings) byCode[f.code] = (byCode[f.code] ?? 0) + 1;
    await db
      .insert(schema.kbAuditCounts)
      .values({ day: today, audit, total: findings.length, summary: byCode })
      .onConflictDoUpdate({
        target: [schema.kbAuditCounts.day, schema.kbAuditCounts.audit],
        set: { total: findings.length, summary: byCode },
      });
    const [old] = await db
      .select({ day: schema.kbAuditCounts.day, total: schema.kbAuditCounts.total })
      .from(schema.kbAuditCounts)
      .where(and(eq(schema.kbAuditCounts.audit, audit), lte(schema.kbAuditCounts.day, cutoff)))
      .orderBy(desc(schema.kbAuditCounts.day))
      .limit(1);
    out.push({ audit, total: findings.length, byCode, weekAgo: old?.total ?? null, weekAgoDay: old?.day ?? null });
  }
  return out;
}
