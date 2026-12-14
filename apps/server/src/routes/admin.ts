/**
 * The admin API (T-0553, runbook Phase 2c, fourth group): every
 * /api/admin/* route. The handlers live in src/api/admin, one module per
 * route with the path mirrored, and the Next route files under
 * src/app/api/admin re-export the same ones. Each starts with the role check
 * from the request's own headers (requireAdminFor, src/lib/admin-guard.ts);
 * admin.test.ts proves every route answers 401 signed out and 403 for a
 * non-admin. Writes that change live content call reloadSnapshot(), which
 * rebuilds this process's snapshot and announces it so Next follows
 * (src/graph/live-sync.ts).
 *
 * Next proxies these paths here when SERVER_ORIGIN is set: keep
 * PROXIED_SOURCES (../proxied.ts) in step with ADMIN_ROUTES.
 */

import { Hono } from "hono";
import { withAdminAudit } from "@/lib/admin-audit";
import { mount, type RouteModule, type RouteTable } from "./mount";
import * as adminAccountsAnonCleanup from "@/api/admin/accounts/anon-cleanup";
import * as adminAudit from "@/api/admin/audit";
import * as adminBanners from "@/api/admin/banners";
import * as adminBannersById from "@/api/admin/banners/[id]";
import * as adminBulkApply from "@/api/admin/bulk/apply";
import * as adminBulkPictogramStyle from "@/api/admin/bulk/pictogram-style";
import * as adminBulkPictogramsApply from "@/api/admin/bulk/pictograms/apply";
import * as adminBulkPictogramsPlan from "@/api/admin/bulk/pictograms/plan";
import * as adminBulkPictogramsTemplate from "@/api/admin/bulk/pictograms/template";
import * as adminBulkPlan from "@/api/admin/bulk/plan";
import * as adminBulkSnapshot from "@/api/admin/bulk/snapshot";
import * as adminBulkTemplate from "@/api/admin/bulk/template";
import * as adminChangelog from "@/api/admin/changelog";
import * as adminChangelogById from "@/api/admin/changelog/[id]";
import * as adminCodes from "@/api/admin/codes";
import * as adminCodesByCode from "@/api/admin/codes/[code]";
import * as adminCombineThemes from "@/api/admin/combine-themes";
import * as adminCombineThemesById from "@/api/admin/combine-themes/[id]";
import * as adminCombineThemesByIdMembers from "@/api/admin/combine-themes/[id]/members";
import * as adminCombineThemesByIdPreviewClosure from "@/api/admin/combine-themes/[id]/preview-closure";
import * as adminCombineThemesByIdPromote from "@/api/admin/combine-themes/[id]/promote";
import * as adminCombineThemesByIdResolve from "@/api/admin/combine-themes/[id]/resolve";
import * as adminCombineBands from "@/api/admin/combine/bands";
import * as adminCombineDaily from "@/api/admin/combine/daily";
import * as adminCombineDailyByDay from "@/api/admin/combine/daily/[day]";
import * as adminCombineDailyDifficulty from "@/api/admin/combine/daily/difficulty";
import * as adminCombineDailyPoolMembers from "@/api/admin/combine/daily/pool-members";
import * as adminCombineDailyPreviewManifest from "@/api/admin/combine/daily/preview-manifest";
import * as adminCombineDailyRegenerate from "@/api/admin/combine/daily/regenerate";
import * as adminCombineDailyResetToday from "@/api/admin/combine/daily/reset-today";
import * as adminCombineRunsActive from "@/api/admin/combine/runs/active";
import * as adminCombineRunsRestartDailyForMe from "@/api/admin/combine/runs/restart-daily-for-me";
import * as adminEmailTest from "@/api/admin/email-test";
import * as adminExport from "@/api/admin/export";
import * as adminFeedback from "@/api/admin/feedback";
import * as adminFeedbackById from "@/api/admin/feedback/[id]";
import * as adminItems from "@/api/admin/items";
import * as adminItemsById from "@/api/admin/items/[id]";
import * as adminItemsByIdPublish from "@/api/admin/items/[id]/publish";
import * as adminItemsByIdThemes from "@/api/admin/items/[id]/themes";
import * as adminItemsByIdUnpublish from "@/api/admin/items/[id]/unpublish";
import * as adminItemsBulk from "@/api/admin/items/bulk";
import * as adminItemsBulkDelete from "@/api/admin/items/bulk-delete";
import * as adminKbAuditByName from "@/api/admin/kb/audit/[name]";
import * as adminKbThemeSummary from "@/api/admin/kb/theme-summary";
import * as adminKbHistory from "@/api/admin/kb/history";
import * as adminKbAuditTrends from "@/api/admin/kb/audit-trends";
import * as adminKbItem from "@/api/admin/kb/item";
import * as adminKbItems from "@/api/admin/kb/items";
import * as adminKbItemsLookup from "@/api/admin/kb/items/lookup";
import * as adminKbImpact from "@/api/admin/kb/impact";
import * as adminKbBatchClose from "@/api/admin/kb/batches/[id]/close";
import * as adminKbBatches from "@/api/admin/kb/batches";
import * as adminKbBatchById from "@/api/admin/kb/batches/[id]";
import * as adminKbBatchProposals from "@/api/admin/kb/batches/[id]/proposals";
import * as adminKbBatchApprove from "@/api/admin/kb/batches/[id]/approve";
import * as adminKbBatchReject from "@/api/admin/kb/batches/[id]/reject";
import * as adminKbBatchImpact from "@/api/admin/kb/batches/[id]/impact";
import * as adminKbTokens from "@/api/admin/kb/tokens";
import * as adminKbTokenMe from "@/api/admin/kb/tokens/me";
import * as adminKbTokenRevoke from "@/api/admin/kb/tokens/[id]/revoke";
import * as adminKbProposals from "@/api/admin/kb/proposals";
import * as adminKbProposalById from "@/api/admin/kb/proposals/[id]";
import * as adminKbProposalWithdraw from "@/api/admin/kb/proposals/[id]/withdraw";
import * as adminKbProposalRevert from "@/api/admin/kb/proposals/[id]/revert";
import * as adminKinds from "@/api/admin/kinds";
import * as adminKindsById from "@/api/admin/kinds/[id]";
import * as adminLinkDailyByDay from "@/api/admin/link/daily/[day]";
import * as adminLinks from "@/api/admin/links";
import * as adminLinksById from "@/api/admin/links/[id]";
import * as adminLinksByIdEvidence from "@/api/admin/links/[id]/evidence";
import * as adminEvidenceById from "@/api/admin/evidence/[id]";
import * as adminSources from "@/api/admin/sources";
import * as adminSourcesById from "@/api/admin/sources/[id]";
import * as adminPictogramsMissing from "@/api/admin/pictograms/missing";
import * as adminRecipes from "@/api/admin/recipes";
import * as adminRecipesById from "@/api/admin/recipes/[id]";
import * as adminSnapshotReload from "@/api/admin/snapshot/reload";
import * as adminStepUp from "@/api/admin/step-up";

export const ADMIN_ROUTES: RouteTable = [
  ["/api/admin/accounts/anon-cleanup", adminAccountsAnonCleanup], // POST
  ["/api/admin/audit", adminAudit], // GET
  ["/api/admin/banners", adminBanners], // GET POST
  ["/api/admin/banners/:id", adminBannersById], // PATCH DELETE
  ["/api/admin/bulk/apply", adminBulkApply], // POST
  ["/api/admin/bulk/pictogram-style", adminBulkPictogramStyle], // GET
  ["/api/admin/bulk/pictograms/apply", adminBulkPictogramsApply], // POST
  ["/api/admin/bulk/pictograms/plan", adminBulkPictogramsPlan], // POST
  ["/api/admin/bulk/pictograms/template", adminBulkPictogramsTemplate], // GET
  ["/api/admin/bulk/plan", adminBulkPlan], // POST
  ["/api/admin/bulk/snapshot", adminBulkSnapshot], // GET
  ["/api/admin/bulk/template", adminBulkTemplate], // GET
  ["/api/admin/changelog", adminChangelog], // GET POST
  ["/api/admin/changelog/:id", adminChangelogById], // PATCH DELETE
  ["/api/admin/codes", adminCodes], // GET POST
  ["/api/admin/codes/:code", adminCodesByCode], // DELETE
  ["/api/admin/combine-themes", adminCombineThemes], // GET POST
  ["/api/admin/combine-themes/:id", adminCombineThemesById], // PATCH DELETE
  ["/api/admin/combine-themes/:id/members", adminCombineThemesByIdMembers], // POST
  ["/api/admin/combine-themes/:id/preview-closure", adminCombineThemesByIdPreviewClosure], // POST
  ["/api/admin/combine-themes/:id/promote", adminCombineThemesByIdPromote], // POST
  ["/api/admin/combine-themes/:id/resolve", adminCombineThemesByIdResolve], // POST
  ["/api/admin/combine/bands", adminCombineBands], // GET
  ["/api/admin/combine/daily", adminCombineDaily], // GET PUT DELETE
  ["/api/admin/combine/daily/:day", adminCombineDailyByDay], // PUT
  ["/api/admin/combine/daily/difficulty", adminCombineDailyDifficulty], // GET
  ["/api/admin/combine/daily/pool-members", adminCombineDailyPoolMembers], // GET
  ["/api/admin/combine/daily/preview-manifest", adminCombineDailyPreviewManifest], // POST
  ["/api/admin/combine/daily/regenerate", adminCombineDailyRegenerate], // POST
  ["/api/admin/combine/daily/reset-today", adminCombineDailyResetToday], // POST
  ["/api/admin/combine/runs/active", adminCombineRunsActive], // GET
  ["/api/admin/combine/runs/restart-daily-for-me", adminCombineRunsRestartDailyForMe], // POST
  ["/api/admin/email-test", adminEmailTest], // GET POST
  ["/api/admin/evidence/:id", adminEvidenceById], // PATCH
  ["/api/admin/export", adminExport], // GET
  ["/api/admin/feedback", adminFeedback], // GET
  ["/api/admin/feedback/:id", adminFeedbackById], // PATCH DELETE
  ["/api/admin/items", adminItems], // GET POST
  ["/api/admin/items/:id", adminItemsById], // GET PATCH DELETE
  ["/api/admin/items/:id/publish", adminItemsByIdPublish], // POST
  ["/api/admin/items/:id/themes", adminItemsByIdThemes], // GET PUT
  ["/api/admin/items/:id/unpublish", adminItemsByIdUnpublish], // POST
  ["/api/admin/items/bulk", adminItemsBulk], // POST
  ["/api/admin/items/bulk-delete", adminItemsBulkDelete], // POST
  ["/api/admin/kb/audit/:name", adminKbAuditByName], // GET
  ["/api/admin/kb/item", adminKbItem], // GET
  ["/api/admin/kb/items", adminKbItems], // GET
  ["/api/admin/kb/items/lookup", adminKbItemsLookup], // GET
  ["/api/admin/kb/impact", adminKbImpact], // GET
  ["/api/admin/kb/batches", adminKbBatches], // GET, POST
  ["/api/admin/kb/batches/:id", adminKbBatchById], // GET, PATCH
  ["/api/admin/kb/batches/:id/close", adminKbBatchClose], // POST
  ["/api/admin/kb/batches/:id/proposals", adminKbBatchProposals], // POST
  ["/api/admin/kb/batches/:id/approve", adminKbBatchApprove], // POST
  ["/api/admin/kb/batches/:id/reject", adminKbBatchReject], // POST
  ["/api/admin/kb/batches/:id/impact", adminKbBatchImpact], // GET
  ["/api/admin/kb/proposals", adminKbProposals], // GET
  ["/api/admin/kb/proposals/:id", adminKbProposalById], // GET, PATCH
  ["/api/admin/kb/proposals/:id/withdraw", adminKbProposalWithdraw], // POST
  ["/api/admin/kb/proposals/:id/revert", adminKbProposalRevert], // POST
  ["/api/admin/kb/theme-summary", adminKbThemeSummary], // GET
  ["/api/admin/kb/history", adminKbHistory], // GET
  ["/api/admin/kb/audit-trends", adminKbAuditTrends], // GET
  ["/api/admin/kb/tokens", adminKbTokens], // GET, POST
  ["/api/admin/kb/tokens/me", adminKbTokenMe], // GET
  ["/api/admin/kb/tokens/:id/revoke", adminKbTokenRevoke], // POST
  ["/api/admin/kinds", adminKinds], // GET POST
  ["/api/admin/kinds/:id", adminKindsById], // PATCH DELETE
  ["/api/admin/link/daily/:day", adminLinkDailyByDay], // PUT DELETE
  ["/api/admin/links", adminLinks], // POST
  ["/api/admin/links/:id", adminLinksById], // PATCH DELETE
  ["/api/admin/links/:id/evidence", adminLinksByIdEvidence], // GET POST
  ["/api/admin/pictograms/missing", adminPictogramsMissing], // GET
  ["/api/admin/recipes", adminRecipes], // POST
  ["/api/admin/recipes/:id", adminRecipesById], // PATCH DELETE
  ["/api/admin/snapshot/reload", adminSnapshotReload], // POST
  ["/api/admin/sources", adminSources], // GET POST
  ["/api/admin/sources/:id", adminSourcesById], // PATCH
  ["/api/admin/step-up", adminStepUp], // POST
];

/** Each write fills in its outcome on the audit row the gate opened (T-0603,
 *  src/lib/admin-audit.ts); the Next route files wrap the same way. */
export const adminRoutes = mount(
  new Hono(),
  ADMIN_ROUTES.map(([path, mod]) => [path, withAdminAudit(mod as RouteModule)] as const),
);
