/**
 * Admin API tokens for the KB MCP against production (T-0690, KB playbook
 * section 4.4). Framework free: the gate in ./admin-guard runs on Next and
 * apps/server alike.
 *
 * - A token is `mo_kb_` + 32 random bytes (base64url). It is shown once when
 *   an admin mints it on the Tokens tab of /admin/kb; only its SHA-256 is
 *   stored, looked up through a unique index.
 * - It acts as its owner, who must still be an admin when it is used, and
 *   expires (7 days by default, at most 30: owner decision, 13 Dec 2026).
 * - It reaches only the routes in TOKEN_ROUTES for the scopes it holds.
 *   Everything else refuses every token (default deny): approving,
 *   rejecting and reverting proposals, every knowledge-base write route,
 *   accounts, codes, banners, feedback, emails, Combine runs and dailies,
 *   step-up, exports, every DELETE, and minting tokens.
 * - Tokens are never stepped up (that rule is for the app's short sessions)
 *   and never deleted, only revoked, so audit rows keep pointing at them.
 */

import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { getDb, schema } from "@/db/client";

export const TOKEN_PREFIX = "mo_kb_";
export const TOKEN_SCOPES = ["kb:read", "kb:audit", "kb:propose"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];
export const DEFAULT_SCOPES: TokenScope[] = ["kb:read", "kb:audit"];
export const DEFAULT_TOKEN_DAYS = 7;
export const MAX_TOKEN_DAYS = 30;

export const isTokenScope = (s: unknown): s is TokenScope => TOKEN_SCOPES.includes(s as TokenScope);

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** `any`: every valid token may call it (the token describing itself). */
type RouteScope = TokenScope | "any";

/**
 * The only routes a token reaches, and the scope each needs. Mirrors the
 * MCP's own allowlist (apps/kb-mcp/src/allowlist.ts) minus approving, which
 * only a signed-in admin does. Add a route here only with a task, and never
 * a knowledge-base write route.
 */
export const TOKEN_ROUTES: ReadonlyArray<{ method: "GET" | "POST" | "PATCH"; path: RegExp; scope: RouteScope }> = [
  { method: "GET", path: /^\/api\/admin\/kb\/tokens\/me$/, scope: "any" },

  // Reads
  { method: "GET", path: /^\/api\/admin\/kb\/items$/, scope: "kb:read" },
  { method: "GET", path: /^\/api\/admin\/kb\/items\/lookup$/, scope: "kb:read" },
  { method: "GET", path: /^\/api\/admin\/kb\/item$/, scope: "kb:read" },
  { method: "GET", path: /^\/api\/admin\/kb\/theme-summary$/, scope: "kb:read" },
  { method: "GET", path: new RegExp(`^/api/admin/links/${UUID}/evidence$`), scope: "kb:read" },
  { method: "GET", path: /^\/api\/admin\/sources$/, scope: "kb:read" },
  { method: "GET", path: /^\/api\/admin\/kinds$/, scope: "kb:read" },
  { method: "GET", path: /^\/api\/admin\/combine-themes$/, scope: "kb:read" },
  { method: "GET", path: /^\/api\/admin\/bulk\/pictogram-style$/, scope: "kb:read" },
  { method: "GET", path: /^\/api\/admin\/kb\/batches$/, scope: "kb:read" },
  { method: "GET", path: new RegExp(`^/api/admin/kb/batches/${UUID}$`), scope: "kb:read" },
  { method: "GET", path: /^\/api\/admin\/kb\/proposals$/, scope: "kb:read" },
  { method: "GET", path: new RegExp(`^/api/admin/kb/proposals/${UUID}$`), scope: "kb:read" },
  // A dry run: applied in a transaction that always rolls back. Heavier
  // than a read, so it has its own, tighter limit (see the gate).
  { method: "GET", path: new RegExp(`^/api/admin/kb/batches/${UUID}/impact$`), scope: "kb:read" },
  { method: "GET", path: /^\/api\/admin\/kb\/impact$/, scope: "kb:read" },

  // Audits
  { method: "GET", path: /^\/api\/admin\/kb\/audit\/[a-z-]+$/, scope: "kb:audit" },

  // Filing proposals writes nothing to the knowledge base.
  { method: "POST", path: /^\/api\/admin\/kb\/batches$/, scope: "kb:propose" },
  { method: "POST", path: new RegExp(`^/api/admin/kb/batches/${UUID}/proposals$`), scope: "kb:propose" },
  { method: "PATCH", path: new RegExp(`^/api/admin/kb/batches/${UUID}$`), scope: "kb:propose" },
  { method: "POST", path: new RegExp(`^/api/admin/kb/batches/${UUID}/close$`), scope: "kb:propose" },
  { method: "PATCH", path: new RegExp(`^/api/admin/kb/proposals/${UUID}$`), scope: "kb:propose" },
  { method: "POST", path: new RegExp(`^/api/admin/kb/proposals/${UUID}/withdraw$`), scope: "kb:propose" },
];

/** The scope a token needs for this route, or null when no token may call it. */
export function tokenRouteScope(method: string, path: string): RouteScope | null {
  const m = method.toUpperCase();
  return TOKEN_ROUTES.find((r) => r.method === m && r.path.test(path))?.scope ?? null;
}

/** Routes whose calls count against the tighter limit. */
export const isHeavyTokenRoute = (path: string): boolean => /\/impact$/.test(path);

/** The `mo_kb_` bearer on a request, or null. A cheap shape test only: the
 *  gates use it to let the request reach the route, which checks it. */
export function adminBearer(headers: Headers): string | null {
  const h = headers.get("authorization");
  if (!h) return null;
  const m = /^Bearer\s+(mo_kb_[A-Za-z0-9_-]{20,100})$/.exec(h.trim());
  return m ? m[1] : null;
}

export const hashTokenSecret = (secret: string): string => createHash("sha256").update(secret).digest("hex");

export function newTokenSecret(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

export type AdminTokenRow = typeof schema.adminTokens.$inferSelect;

/** A token's state at `now`. */
export function tokenState(t: Pick<AdminTokenRow, "revokedAt" | "expiresAt">, now = new Date()): "active" | "revoked" | "expired" {
  if (t.revokedAt) return "revoked";
  if (t.expiresAt.getTime() <= now.getTime()) return "expired";
  return "active";
}

/**
 * The token and its owner for a presented secret, or null if it doesn't
 * exist, is revoked or has expired. Looked up by the secret's hash, so the
 * comparison never touches the secret itself.
 */
export async function findActiveToken(secret: string, now = new Date()) {
  const [row] = await getDb()
    .select({ token: schema.adminTokens, user: schema.authUser })
    .from(schema.adminTokens)
    .innerJoin(schema.authUser, eq(schema.authUser.id, schema.adminTokens.userId))
    .where(eq(schema.adminTokens.secretHash, hashTokenSecret(secret)))
    .limit(1);
  if (!row || tokenState(row.token, now) !== "active") return null;
  return row;
}

/** Note the token's use: at most once a minute, so reads don't write each time. */
export async function touchToken(id: string, ip: string | null, now = new Date()): Promise<void> {
  try {
    await getDb()
      .update(schema.adminTokens)
      .set({ lastUsedAt: now, lastUsedIp: ip })
      .where(
        and(
          eq(schema.adminTokens.id, id),
          // Typed operators, not a raw sql template: postgres-js can't bind a
          // bare Date there, and every use failed (T-0780).
          or(isNull(schema.adminTokens.lastUsedAt), lt(schema.adminTokens.lastUsedAt, new Date(now.getTime() - 60_000))),
        ),
      );
  } catch (err) {
    console.error("[admin-tokens] could not note use", id, err);
  }
}

/** Mint a token for an admin. Returns the row and the secret, shown once. */
export async function mintToken(
  userId: string,
  opts: { label: string; scopes: TokenScope[]; days: number },
  now = new Date(),
): Promise<{ token: AdminTokenRow; secret: string }> {
  const secret = newTokenSecret();
  const [token] = await getDb()
    .insert(schema.adminTokens)
    .values({
      userId,
      label: opts.label,
      secretHash: hashTokenSecret(secret),
      scopes: [...new Set(opts.scopes)],
      expiresAt: new Date(now.getTime() + opts.days * 86_400_000),
    })
    .returning();
  return { token, secret };
}

/** Every token, newest first, with its owner's name. */
export async function listTokens() {
  return getDb()
    .select({ token: schema.adminTokens, ownerName: schema.authUser.name, ownerEmail: schema.authUser.email })
    .from(schema.adminTokens)
    .leftJoin(schema.authUser, eq(schema.authUser.id, schema.adminTokens.userId))
    .orderBy(desc(schema.adminTokens.createdAt));
}

/** Revoke a token (idempotent). False when there is no such token. */
export async function revokeToken(id: string, now = new Date()): Promise<AdminTokenRow | null> {
  const db = getDb();
  await db
    .update(schema.adminTokens)
    .set({ revokedAt: now })
    .where(and(eq(schema.adminTokens.id, id), isNull(schema.adminTokens.revokedAt)));
  const [row] = await db.select().from(schema.adminTokens).where(eq(schema.adminTokens.id, id)).limit(1);
  return row ?? null;
}

/** The fields an admin sees: never the hash. */
export function tokenJson(t: AdminTokenRow, owner?: { name: string | null; email: string | null }, now = new Date()) {
  return {
    id: t.id,
    label: t.label,
    scopes: t.scopes.filter(isTokenScope),
    state: tokenState(t, now),
    owner: owner?.name || owner?.email || null,
    createdAt: t.createdAt.toISOString(),
    expiresAt: t.expiresAt.toISOString(),
    lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
    lastUsedIp: t.lastUsedIp,
    revokedAt: t.revokedAt?.toISOString() ?? null,
  };
}
