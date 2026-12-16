import { asc, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";

const CODE_RE = /^[a-z][a-z0-9-]*$/;

/** GET /api/admin/kinds — list all kinds ordered by position. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.kinds)
    .orderBy(asc(schema.kinds.position), asc(schema.kinds.code));
  return Response.json({ kinds: rows });
}

/** POST /api/admin/kinds — create.
 *  Body: { code: string, label: string, description?: string | null, position?: number, parent?: string | null }
 *  code must match [a-z][a-z0-9-]* and be unique. `parent` makes it a
 *  sub-kind of that top-level kind (T-0802, T-0813): one level deep only.
 */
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

  const parent = typeof body.parent === "string" && body.parent.trim() ? body.parent.trim() : null;

  const db = getDb();
  if (parent) {
    const [p] = await db
      .select({ code: schema.kinds.code, parent: schema.kinds.parent })
      .from(schema.kinds)
      .where(eq(schema.kinds.code, parent))
      .limit(1);
    if (!p) return Response.json({ error: "unknown_parent", message: `no kind ${parent}` }, { status: 400 });
    if (p.parent) {
      return Response.json(
        { error: "nested_subkind", message: `${parent} is itself a sub-kind; sub-kinds go one level deep` },
        { status: 400 },
      );
    }
  }
  const existing = await db
    .select({ code: schema.kinds.code })
    .from(schema.kinds)
    .where(eq(schema.kinds.code, code))
    .limit(1);
  if (existing.length) {
    return Response.json({ error: "already_exists" }, { status: 409 });
  }

  let position: number;
  if (typeof body.position === "number" && Number.isInteger(body.position) && body.position >= 0) {
    position = body.position;
  } else {
    const [last] = await db
      .select({ position: schema.kinds.position })
      .from(schema.kinds)
      .orderBy(desc(schema.kinds.position))
      .limit(1);
    position = last ? last.position + 1 : 0;
  }

  const [inserted] = await db
    .insert(schema.kinds)
    .values({ code, label, description, position, parent })
    .returning();

  return Response.json({ kind: inserted }, { status: 201 });
}
