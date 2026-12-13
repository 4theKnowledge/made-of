import { adminSessionFor, adminTokenOf } from "@/lib/admin-guard";

/** GET /api/admin/kb/tokens/me — the token this request came with: its
 *  label, scopes and expiry (the KB MCP registers its tools from the
 *  scopes), or null for a signed-in admin (T-0690). Contract:
 *  KbTokenMeResponse. */
export async function GET(req: Request) {
  const { session, denied } = await adminSessionFor(req);
  if (denied) return denied;
  const t = adminTokenOf(session);
  return Response.json({
    token: t ? { id: t.id, label: t.label, scopes: t.scopes, expiresAt: t.expiresAt.toISOString() } : null,
  });
}
