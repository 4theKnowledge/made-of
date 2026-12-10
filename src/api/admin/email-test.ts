import { eq } from "drizzle-orm";
import { requireAdminFor } from "@/lib/admin-guard";
import { getSessionFor } from "@/lib/request-session";
import { getDb, schema } from "@/db/client";
import { limiters } from "@/api/rate-limit";
import {
  isTestEmailKind,
  renderTestEmail,
  sendTestEmail,
  TestEmailError,
} from "@/lib/email/test-emails";

/**
 * Admin test emails (T-0444).
 *
 * GET  ?kind=daily_reminder|sign_in_code (the magic-link preview retired with magic links, T-0577) → { subject, html, text } preview.
 * POST { kind, to }                      → sends a test copy to `to`.
 *
 * Admin only. Sends are rate-limited per admin, and the audit line logs the
 * recipient's domain only, never the full address.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function adminContext(req: Request) {
  const session = await getSessionFor(req.headers);
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { userId: null, timeZone: null };
  const [row] = await getDb()
    .select({ timezone: schema.authUser.timezone })
    .from(schema.authUser)
    .where(eq(schema.authUser.id, userId))
    .limit(1);
  return { userId, timeZone: row?.timezone ?? null };
}

export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const kind = new URL(req.url).searchParams.get("kind");
  if (!isTestEmailKind(kind)) return Response.json({ error: "invalid_kind" }, { status: 400 });
  const { timeZone } = await adminContext(req);
  try {
    const mail = await renderTestEmail(kind, { timeZone });
    return Response.json(mail);
  } catch (e) {
    if (e instanceof TestEmailError) return Response.json({ error: "unavailable", message: e.message }, { status: 409 });
    throw e;
  }
}

export async function POST(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { userId, timeZone } = await adminContext(req);

  const rl = limiters.adminEmailTest.take(`admin:email-test:${userId}`);
  if (!rl.ok) {
    return Response.json(
      { error: "rate_limited", message: "Too many test emails. Try again in a minute.", retryAfterMs: rl.retryAfterMs },
      { status: 429, headers: { "retry-after": Math.ceil(rl.retryAfterMs / 1000).toString() } },
    );
  }

  let body: { kind?: unknown; to?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!isTestEmailKind(body.kind)) return Response.json({ error: "invalid_kind" }, { status: 400 });
  const to = typeof body.to === "string" ? body.to.trim() : "";
  if (!to || to.length > 254 || !EMAIL_RE.test(to)) {
    return Response.json({ error: "invalid_email", message: "Enter a valid email address." }, { status: 400 });
  }

  let mail;
  try {
    mail = await renderTestEmail(body.kind, { timeZone });
  } catch (e) {
    if (e instanceof TestEmailError) return Response.json({ error: "unavailable", message: e.message }, { status: 409 });
    throw e;
  }
  const out = await sendTestEmail(body.kind, to, mail);
  const why = out.status === "failed" ? ` error=${JSON.stringify(out.error.slice(0, 300))}` : "";
  console.warn(
    `[admin-action] email-test kind=${body.kind} toDomain=${to.split("@")[1]} status=${out.status}${why} actorUserId=${userId ?? "unknown"}`,
  );
  if (out.status === "failed") {
    // 422, not 502: Cloudflare swaps an origin 5xx for its own HTML page,
    // which hides Resend's reason from the admin UI (T-0467).
    return Response.json({ error: "send_failed", message: out.error }, { status: 422 });
  }
  return Response.json({ ok: true, status: out.status });
}
