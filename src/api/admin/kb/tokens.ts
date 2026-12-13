import { KbTokenCreate } from "@made-of/contract/admin-kb";
import { adminSessionFor, adminTokenOf } from "@/lib/admin-guard";
import { listTokens, mintToken, tokenJson } from "@/lib/admin-tokens";
import { invalidBody, jsonBody } from "@/lib/kb-evidence";

/**
 * Admin API tokens for the KB MCP in production (T-0690, KB playbook 4.4).
 * Signed-in admins only: no token is on the scope list for these routes,
 * and a token request is refused here as well.
 */
async function sessionAdmin(req: Request) {
  const { session, denied } = await adminSessionFor(req);
  if (denied) return { userId: null, denied };
  if (adminTokenOf(session)) return { userId: null, denied: Response.json({ error: "token_scope" }, { status: 403 }) };
  return { userId: session.user.id, denied: null };
}

/** GET /api/admin/kb/tokens — every token, newest first, never a secret or
 *  hash. Contract: KbTokenListResponse. */
export async function GET(req: Request) {
  const { denied } = await sessionAdmin(req);
  if (denied) return denied;
  const rows = await listTokens();
  return Response.json(
    { tokens: rows.map((r) => tokenJson(r.token, { name: r.ownerName, email: r.ownerEmail })) },
    { headers: { "cache-control": "no-store" } },
  );
}

/** POST /api/admin/kb/tokens — mint a token for the signed-in admin. The
 *  secret is in this response only. Contract: KbTokenCreate in,
 *  KbTokenCreateResponse out. */
export async function POST(req: Request) {
  const { userId, denied } = await sessionAdmin(req);
  if (denied) return denied;
  const body = await jsonBody(req);
  if (body === null) return Response.json({ error: "invalid_json" }, { status: 400 });
  const parsed = KbTokenCreate.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error);
  const { token, secret } = await mintToken(userId, parsed.data);
  return Response.json({ token: tokenJson(token), secret }, { status: 201, headers: { "cache-control": "no-store" } });
}
