import { requireAdminFor } from "@/lib/admin-guard";
import { BULK_UPLOAD_TEMPLATE } from "@/lib/bulk-upload/template";

/** GET /api/admin/bulk/template — download a worked example pack. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  return Response.json(BULK_UPLOAD_TEMPLATE, {
    headers: {
      "cache-control": "private, no-store",
      "content-disposition": `attachment; filename="made-of-bulk-template.json"`,
    },
  });
}
