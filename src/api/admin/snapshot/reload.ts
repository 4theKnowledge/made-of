import { requireAdminFor } from "@/lib/admin-guard";
import { reloadSnapshot } from "@/graph/live";

/** POST /api/admin/snapshot/reload — manually trigger a snapshot rebuild. */
export async function POST(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const snap = await reloadSnapshot();
  return Response.json({ snapshotVersion: snap.version });
}
