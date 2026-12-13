/**
 * Server-side loaders for the /admin/kb cockpit (T-0689): the same shapes
 * the proposal routes answer with. They live in src/lib/kb-proposals/views
 * so GET /api/admin/kb/history serves the app the same rows (T-0741).
 */

export { loadBatchView, loadHistory, type BatchJson, type ProposalJson, type ProposalView } from "@/lib/kb-proposals/views";
