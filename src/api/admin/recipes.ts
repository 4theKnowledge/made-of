import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";
import { invalidateRunsForItems } from "@/combine/run-store";
import { reloadSnapshot } from "@/graph/live";

/** POST /api/admin/recipes — create a recipe for an item.
 *  Body: { itemId: string, label?: string | null, position?: number }.
 *  If position is not provided, we append (max + 1). */
export async function POST(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const itemId = typeof body.itemId === "string" ? body.itemId : null;
  if (!itemId) return Response.json({ error: "item_required" }, { status: 400 });

  const db = getDb();
  const [item] = await db
    .select({ id: schema.items.id })
    .from(schema.items)
    .where(eq(schema.items.id, itemId))
    .limit(1);
  if (!item) return Response.json({ error: "item_not_found" }, { status: 404 });

  const label =
    typeof body.label === "string" && body.label.trim() ? body.label.trim() : null;

  let position: number;
  if (typeof body.position === "number" && Number.isInteger(body.position) && body.position >= 0) {
    position = body.position;
  } else {
    const [last] = await db
      .select({ position: schema.recipes.position })
      .from(schema.recipes)
      .where(eq(schema.recipes.itemId, itemId))
      .orderBy(desc(schema.recipes.position))
      .limit(1);
    position = last ? last.position + 1 : 0;
  }

  const [inserted] = await db
    .insert(schema.recipes)
    .values({ itemId, label, position })
    .returning();

  await reloadSnapshot();
  const invalidatedRuns = await invalidateRunsForItems([itemId]);
  return Response.json({ recipe: inserted, invalidatedRuns }, { status: 201 });
}
