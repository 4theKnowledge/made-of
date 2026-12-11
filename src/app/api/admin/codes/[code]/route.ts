import { withAdminAudit } from "@/lib/admin-audit";
import * as routes from "@/api/admin/codes/[code]";

// Each write fills in its outcome on the audit row the gate opened (T-0603).
const handlers = withAdminAudit(routes);

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0553); see @/api/admin/codes/[code]. */
export const { DELETE } = handlers;
