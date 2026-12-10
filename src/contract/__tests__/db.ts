/**
 * Direct database access for contract-test fixtures: things a player can't
 * create through the API (a draft item, an admin) and facts to check the
 * API against (canary links). Needs DATABASE_URL, which the dev container
 * has. Everything created here is removed by the test that made it.
 */

import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import type { Client } from "./harness";

/** Make a signed-in client an admin, with a fresh session that knows it. */
export async function makeAdmin(client: Client): Promise<void> {
  if (!client.email) throw new Error("sign in first");
  await getDb().update(schema.authUser).set({ role: "admin" }).where(eq(schema.authUser.email, client.email));
  await client.refreshSession();
}

/** Insert a draft item (or, with `canary`, a live canary item); returns its
 *  slug and name, and a remover. */
export async function insertDraftItem(
  { canary = false }: { canary?: boolean } = {},
): Promise<{ slug: string; name: string; remove: () => Promise<void> }> {
  const tag = randomUUID().slice(0, 8);
  const slug = `contract-${canary ? "canary" : "draft"}-${tag}`;
  const name = `Contract ${canary ? "canary" : "draft"} ${tag}`;
  const id = randomUUID();
  await getDb()
    .insert(schema.items)
    .values({ id, slug, name, tier: "M", kind: "substance", status: canary ? "live" : "draft", isCanary: canary });
  return {
    slug,
    name,
    remove: async () => {
      await getDb().delete(schema.items).where(inArray(schema.items.id, [id]));
    },
  };
}

export interface CanaryPair {
  /** The item the canary hangs off (its recipe or item-level link). */
  from: string;
  /** The invented other end. */
  to: string;
}

/** Every canary link as a pair of item slugs. */
export async function canaryPairs(): Promise<CanaryPair[]> {
  const res = await getDb().execute<{ from_slug: string; to_slug: string }>(sql`
    SELECT src.slug AS from_slug, dst.slug AS to_slug
    FROM links l
    LEFT JOIN recipes r ON r.id = l.recipe_id
    JOIN items src ON src.id = COALESCE(l.item_id, r.item_id)
    JOIN items dst ON dst.id = l.target_item_id
    WHERE l.is_canary
  `);
  const rows = (res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[]);
  return (rows as Array<{ from_slug: string; to_slug: string }>).map((r) => ({ from: r.from_slug, to: r.to_slug }));
}

/** Number of live items: the size of "the whole graph". */
export async function liveItemCount(): Promise<number> {
  const res = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM items WHERE status = 'live'`);
  const rows = (res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[]);
  return Number((rows as Array<{ n: number }>)[0].n);
}

/** Number of live canary items (the Directory leaves them out). */
export async function canaryItemCount(): Promise<number> {
  const res = await getDb().execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM items WHERE status = 'live' AND is_canary`,
  );
  const rows = (res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[]);
  return Number((rows as Array<{ n: number }>)[0].n);
}
