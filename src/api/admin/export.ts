import { requireAdminFor } from "@/lib/admin-guard";
import { exportAll } from "@/lib/admin-export";

/** GET /api/admin/export — dump the DB as a `Data*`-shape JSON. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const payload = await exportAll();
  return Response.json(payload, {
    headers: {
      "content-disposition": `attachment; filename=\"made-of-export-${new Date().toISOString().slice(0, 10)}.json\"`,
    },
  });
}
