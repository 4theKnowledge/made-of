import { requireAdminFor } from "@/lib/admin-guard";
import {
  planPictogramUpload,
  type PictogramPayload,
} from "@/lib/bulk-upload/pictogram-upload";

/** POST /api/admin/bulk/pictograms/plan — classify a pictogram-only
 *  payload against the current DB. Returns the plan the admin reviews. */
export async function POST(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;

  let payload: PictogramPayload;
  try {
    payload = (await req.json()) as PictogramPayload;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!payload || typeof payload !== "object") {
    return Response.json({ error: "payload_not_object" }, { status: 400 });
  }

  const plan = await planPictogramUpload(payload);
  return Response.json({ ok: true, plan });
}
