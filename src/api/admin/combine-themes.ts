import { asc, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";

const CODE_RE = /^[a-z][a-z0-9-]*$/;

export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.combineThemes)
    .orderBy(asc(schema.combineThemes.position), asc(schema.combineThemes.code));
  return Response.json({ themes: rows });
}

export async function POST(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const code = typeof body.code === "string" ? body.code.trim().toLowerCase() : "";
  const label = typeof body.label === "string" ? body.label.trim() : "";
  if (!code) return Response.json({ error: "code_required" }, { status: 400 });
  if (!CODE_RE.test(code)) {
    return Response.json(
      { error: "invalid_code", message: "code must be lowercase, start with a letter, use only a-z 0-9 -" },
      { status: 400 },
    );
  }
  if (!label) return Response.json({ error: "label_required" }, { status: 400 });

  const description = typeof body.description === "string" && body.description.trim() ? body.description.trim() : null;

  const db = getDb();
  const existing = await db
    .select({ code: schema.combineThemes.code })
    .from(schema.combineThemes)
    .where(eq(schema.combineThemes.code, code))
    .limit(1);
  if (existing.length) return Response.json({ error: "already_exists" }, { status: 409 });

  let position: number;
  if (typeof body.position === "number" && Number.isInteger(body.position) && body.position >= 0) {
    position = body.position;
  } else {
    const [last] = await db
      .select({ position: schema.combineThemes.position })
      .from(schema.combineThemes)
      .orderBy(desc(schema.combineThemes.position))
      .limit(1);
    position = last ? last.position + 1 : 0;
  }

  const [inserted] = await db
    .insert(schema.combineThemes)
    .values({ code, label, description, position })
    .returning();

  return Response.json({ theme: inserted }, { status: 201 });
}
