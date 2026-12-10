import { requireAdminFor } from "@/lib/admin-guard";
import { PICTOGRAM_STYLE_GUIDE } from "@/lib/bulk-upload/pictogram-style-guide";

/** GET /api/admin/bulk/pictogram-style — download the pictogram style
 *  guide as markdown. Hand this to an AI with a list of item names. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  return new Response(PICTOGRAM_STYLE_GUIDE, {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "cache-control": "private, no-store",
      "content-disposition": `attachment; filename="made-of-pictogram-style.md"`,
    },
  });
}
