import { adminSessionFor, adminTokenOf } from "@/lib/admin-guard";
import { revokeToken, tokenJson } from "@/lib/admin-tokens";
import { UUID } from "../../_proposals";

/** POST /api/admin/kb/tokens/:id/revoke — revoke a token at once
 *  (idempotent). Signed-in admins only (T-0690). Contract: { token: KbToken }. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { session, denied } = await adminSessionFor(req);
  if (denied) return denied;
  if (adminTokenOf(session)) return Response.json({ error: "token_scope" }, { status: 403 });
  const { id } = await ctx.params;
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
  const row = await revokeToken(id);
  if (!row) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json({ token: tokenJson(row) });
}
