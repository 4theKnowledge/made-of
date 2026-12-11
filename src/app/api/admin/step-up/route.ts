import { withAdminAudit } from "@/lib/admin-audit";
import * as routes from "@/api/admin/step-up";

// Each write fills in its outcome on the audit row the gate opened (T-0603).
const handlers = withAdminAudit(routes);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared with apps/server, which serves this path when SERVER_ORIGIN is
 *  set (T-0603); see @/api/admin/step-up. */
export const { POST } = handlers;
