import { requireAdminFor } from "@/lib/admin-guard";
import { AUDIT_NAMES, isAuditName, runAudit } from "@/lib/kb-audit/audits";
import { loadAuditInput } from "@/lib/kb-audit/load";

const MAX_PAGE = 50;

/** GET /api/admin/kb/audit/[name]?theme=&code=&cursor=&limit= — one KB
 *  audit (T-0687, playbook 6.2): `{ audit, summary, total, findings,
 *  cursor }`, at most 50 findings a page, most severe first. `code` keeps
 *  only findings of that code. The cursor is the next offset; null at the
 *  end. Read-only, content tables only. Contract: KbAuditResponse. */
export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { name } = await params;
  if (!isAuditName(name)) {
    return Response.json({ error: "unknown_audit", audits: AUDIT_NAMES }, { status: 404 });
  }
  const url = new URL(req.url);
  const theme = url.searchParams.get("theme") || undefined;
  const code = url.searchParams.get("code") || undefined;
  const offset = Math.max(0, Number(url.searchParams.get("cursor")) || 0);
  const limit = Math.min(MAX_PAGE, Math.max(1, Number(url.searchParams.get("limit")) || MAX_PAGE));

  const input = await loadAuditInput();
  if (theme && !input.themes.some((t) => t.code === theme)) {
    return Response.json({ error: "unknown_theme" }, { status: 404 });
  }
  const result = runAudit(name, input, { theme });
  const findings = code ? result.findings.filter((f) => f.code === code) : result.findings;
  const counts: Record<string, number> = {};
  for (const f of result.findings) counts[f.code] = (counts[f.code] ?? 0) + 1;
  const page = findings.slice(offset, offset + limit);
  return Response.json({
    audit: name,
    theme: theme ?? null,
    summary: { ...result.summary, findingsByCode: counts },
    total: findings.length,
    findings: page,
    cursor: offset + limit < findings.length ? String(offset + limit) : null,
  });
}
