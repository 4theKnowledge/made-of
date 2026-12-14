import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";
import { invalidateRunsForThemes } from "@/combine/run-store";
import {
  countUsersAffectedByItemRemoval,
  countUsersCompletedAtVersion,
} from "@/combine/completion-impact";
import { reloadSnapshot } from "@/graph/live";
import { planMembership, writeMembership } from "@/lib/kb-ops/theme-members";

/**
 * POST /api/admin/combine-themes/[id]/members
 * Body: { add?: string[]; remove?: string[]; applyClosure?: boolean }
 *
 * Bulk add/remove item memberships for one theme in a single transaction.
 * When the theme has a closure_config set and applyClosure !== false,
 * `add` is expanded via the closure before writing. Returns the resulting
 * member id set so the client can reconcile.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const { id } = await params;
  const themeCode = decodeURIComponent(id);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const toStringArray = (v: unknown): string[] =>
    Array.isArray(v)
      ? Array.from(new Set((v as unknown[]).filter((x): x is string => typeof x === "string" && x.length > 0)))
      : [];

  const addRaw = toStringArray(body.add);
  const remove = toStringArray(body.remove);
  const applyClosure = body.applyClosure !== false; // default true
  const force = body.force === true;

  if (addRaw.length === 0 && remove.length === 0) {
    return Response.json({ error: "no_changes" }, { status: 400 });
  }
  const overlap = addRaw.filter((x) => remove.includes(x));
  if (overlap.length) {
    return Response.json(
      { error: "add_remove_overlap", message: `items appear in both add and remove: ${overlap.join(", ")}` },
      { status: 400 },
    );
  }

  const db = getDb();

  const [theme] = await db
    .select({
      code: schema.combineThemes.code,
      closureConfig: schema.combineThemes.closureConfig,
      collectionVersion: schema.combineThemes.collectionVersion,
    })
    .from(schema.combineThemes)
    .where(eq(schema.combineThemes.code, themeCode))
    .limit(1);
  if (!theme) return Response.json({ error: "theme_not_found" }, { status: 404 });

  // T-0222: admin friction. The membership write bumps the collection_version,
  // which drops players at 100% below the threshold. Removing items also
  // affects every endless-scope discovery of those items from this theme's
  // bar. Report both counts up-front so the admin UI can confirm; the client
  // re-POSTs with `{ force: true }` to proceed.
  //
  // Scope the discovery-impact count to items that were *actually* in the
  // theme before this call. Endless-scope discoveries are shared across all
  // endless themes (CLAUDE.md), so the raw count of "users who discovered
  // these items" fires even when the items were never in this theme —
  // e.g. creating a brand-new theme and dragging items around on it should
  // not warn about players' existing discoveries in another theme. (T-0271)
  if (!force) {
    const existingMemberIds = remove.length > 0
      ? new Set(
          (
            await db
              .select({ itemId: schema.itemCombineThemes.itemId })
              .from(schema.itemCombineThemes)
              .where(
                and(
                  eq(schema.itemCombineThemes.themeCode, themeCode),
                  inArray(schema.itemCombineThemes.itemId, remove),
                ),
              )
          ).map((r) => r.itemId),
        )
      : new Set<string>();
    const actuallyRemoving = remove.filter((id) => existingMemberIds.has(id));
    const [completedUsers, discoveryUsers] = await Promise.all([
      countUsersCompletedAtVersion(db, themeCode, theme.collectionVersion),
      actuallyRemoving.length > 0
        ? countUsersAffectedByItemRemoval(db, actuallyRemoving)
        : Promise.resolve(0),
    ]);
    if (completedUsers > 0 || discoveryUsers > 0) {
      const bits: string[] = [];
      if (completedUsers > 0) {
        bits.push(
          `${completedUsers} player${completedUsers === 1 ? " will" : "s will"} drop below 100% on this theme`,
        );
      }
      if (discoveryUsers > 0) {
        bits.push(
          `${discoveryUsers} player${discoveryUsers === 1 ? "'s" : "s'"} discoveries reference the removed item${actuallyRemoving.length === 1 ? "" : "s"}`,
        );
      }
      return Response.json(
        {
          error: "confirm_required",
          reason: "membership_change_affects_players",
          completedUsers,
          discoveryUsers,
          message: `${bits.join("; ")}. Pass { force: true } to proceed.`,
        },
        { status: 409 },
      );
    }
  }

  // Compute the effective add set: with the closure enabled and not opted
  // out, adds expand to every dependency the closure pulls in (source
  // closure), and closure rows that fell out of it are pruned (T-0288).
  // Shared with the knowledge-base theme.members op (T-0695).
  const plan = await planMembership(db, { code: themeCode, closureConfig: theme.closureConfig }, addRaw, remove, applyClosure);
  const add = [...plan.manualAdd, ...plan.closureAdd];
  if (add.length) {
    const known = await db
      .select({ id: schema.items.id })
      .from(schema.items)
      .where(inArray(schema.items.id, add));
    const knownSet = new Set(known.map((k) => k.id));
    const unknown = add.filter((id) => !knownSet.has(id));
    if (unknown.length) {
      return Response.json({ error: "unknown_items", unknown }, { status: 400 });
    }
  }

  await db.transaction((tx) => writeMembership(tx, themeCode, plan));

  const finalRows = await db
    .select({ itemId: schema.itemCombineThemes.itemId, source: schema.itemCombineThemes.source })
    .from(schema.itemCombineThemes)
    .where(eq(schema.itemCombineThemes.themeCode, themeCode));

  await reloadSnapshot();
  const invalidatedRuns = await invalidateRunsForThemes([themeCode]);

  return Response.json({
    members: finalRows.map((r) => r.itemId),
    memberSources: Object.fromEntries(finalRows.map((r) => [r.itemId, r.source])),
    applied: {
      manual: plan.manualAdd,
      closure: plan.closureAdd,
      remove,
      closureRemove: plan.closureRemove,
    },
    invalidatedRuns,
  });
}
