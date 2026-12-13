/**
 * The admin audit log and step-up (runbook Phase 4b steps 2 and 3, T-0603).
 * Admin-only (role-checked, `/api/admin/` is exempt from the player route
 * map), so these are not in `routes`; the app imports them as types.
 */

import { z } from "zod";

/** One admin write. `status` is null while the handler runs (or for good
 *  on a route that doesn't record its outcome); never the request body. */
export const AdminAuditEntry = z.object({
  id: z.number().int(),
  userId: z.string().nullable(),
  userName: z.string().nullable(),
  userEmail: z.string().nullable(),
  method: z.string(),
  path: z.string(),
  targetId: z.string().nullable(),
  status: z.number().int().nullable(),
  /** `app`, `kb-mcp`, `kb-proposal`, or null for the website (T-0689). */
  client: z.string().nullable().optional(),
  /** The knowledge-base proposal an approval applied (T-0689). */
  proposalId: z.string().nullable().optional(),
  /** The admin token's label, when the write came with one or applied a proposal filed with one (T-0690). */
  tokenLabel: z.string().nullable().optional(),
  createdAt: z.string(),
});
export type AdminAuditEntry = z.infer<typeof AdminAuditEntry>;

/** `GET /api/admin/audit?before=<id>&limit=<n>`: newest first; pass
 *  `nextBefore` as `before` for the next page (null at the end). */
export const AdminAuditList = {
  response: z.object({
    entries: z.array(AdminAuditEntry),
    nextBefore: z.number().int().nullable(),
  }),
};

/** `POST /api/admin/step-up`: opens a five-minute window for app admin
 *  writes on this session. App admin writes without one get 403
 *  `{ error: "step_up_required" }`. */
export const AdminStepUp = {
  response: z.object({ ok: z.literal(true), expiresAt: z.string() }),
};
