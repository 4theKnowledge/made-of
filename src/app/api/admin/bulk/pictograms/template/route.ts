import { withAdminAudit } from "@/lib/admin-audit";
import * as routes from "@/api/admin/bulk/pictograms/template";

// Each write fills in its outcome on the audit row the gate opened (T-0603).
const handlers = withAdminAudit(routes);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0553); see @/api/admin/bulk/pictograms/template. */
export const { GET } = handlers;
