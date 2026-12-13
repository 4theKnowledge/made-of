import { requireAdminFor } from "@/lib/admin-guard";
import { applyBulk } from "@/lib/bulk-upload/apply";
import { reloadSnapshot } from "@/graph/live";
import { invalidateRunsForItems } from "@/combine/run-store";
import type { BulkPack, ItemDecision } from "@/lib/bulk-upload/types";

interface ApplyBody {
  pack: BulkPack;
  decisions: Record<string, ItemDecision>;
  dryRun?: boolean;
}

/** POST /api/admin/bulk/apply — commit a planned bulk upload. */
export async function POST(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;

  let body: ApplyBody;
  try {
    body = (await req.json()) as ApplyBody;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  if (!body.pack || typeof body.pack !== "object") {
    return Response.json({ error: "pack_required" }, { status: 400 });
  }
  if (!body.decisions || typeof body.decisions !== "object") {
    return Response.json({ error: "decisions_required" }, { status: 400 });
  }

  const result = await applyBulk({
    pack: body.pack,
    decisions: body.decisions,
    dryRun: !!body.dryRun,
  });

  if (result.ok && !result.dryRun) {
    const snap = await reloadSnapshot();
    // End runs only in the themes of items whose Combine part changed
    // (T-0631): an evidence-only pack ends none.
    const invalidatedRuns = await invalidateRunsForItems(result.playItemIds);
    return Response.json({ ...result, snapshotVersion: snap.version, invalidatedRuns });
  }
  return Response.json(result, { status: result.ok ? 200 : 400 });
}
