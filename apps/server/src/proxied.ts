/**
 * The paths apps/server serves that Next proxies to it when SERVER_ORIGIN is
 * set (T-0540), in Next's rewrite `source` syntax. next.config.ts imports
 * this file, so it must stay import-free. Add a route group here in the same
 * change that moves it into apps/server; app.test.ts checks every entry is
 * served.
 */
export const PROXIED_SOURCES = [
  // Read-only items group (routes/items.ts).
  "/api/search",
  // Listed for app.test's served check; `/api/items/:code` matches it too.
  "/api/items/directory",
  "/api/items/:code",
  "/api/items/:code/everything",
  "/api/view/:code",
  "/api/pictograms/item/:name",
  "/api/pictograms/kind/:code",
  // Path and evidence (routes/path-evidence.ts).
  "/api/path",
  "/api/links/:code/evidence",
  // Link (routes/link.ts). Listed one by one: a `/api/link/:path*` source
  // would also send paths the server doesn't serve.
  "/api/link",
  "/api/link/move",
  "/api/link/hint",
  "/api/link/neighbours",
  "/api/link/giveup",
  "/api/link/freeplay/start",
  "/api/link/daily/finish",
  "/api/link/daily/status",
  "/api/link/daily/leaderboard",
  // Account pages as data (routes/account.ts, T-0560). Only these two: the
  // other /api/account/* routes are still Next's.
  "/api/account/collections",
  "/api/account/combine",
  // Admin (routes/admin.ts, T-0553): every /api/admin/* route, one by one.
  "/api/admin/banners",
  "/api/admin/banners/:id",
  "/api/admin/bulk/apply",
  "/api/admin/bulk/pictogram-style",
  "/api/admin/bulk/pictograms/apply",
  "/api/admin/bulk/pictograms/plan",
  "/api/admin/bulk/pictograms/template",
  "/api/admin/bulk/plan",
  "/api/admin/bulk/snapshot",
  "/api/admin/bulk/template",
  "/api/admin/changelog",
  "/api/admin/changelog/:id",
  "/api/admin/codes",
  "/api/admin/codes/:code",
  "/api/admin/combine-themes",
  "/api/admin/combine-themes/:id",
  "/api/admin/combine-themes/:id/members",
  "/api/admin/combine-themes/:id/preview-closure",
  "/api/admin/combine-themes/:id/promote",
  "/api/admin/combine-themes/:id/resolve",
  "/api/admin/combine/bands",
  "/api/admin/combine/daily",
  "/api/admin/combine/daily/:day",
  "/api/admin/combine/daily/difficulty",
  "/api/admin/combine/daily/pool-members",
  "/api/admin/combine/daily/preview-manifest",
  "/api/admin/combine/daily/regenerate",
  "/api/admin/combine/daily/reset-today",
  "/api/admin/combine/runs/restart-daily-for-me",
  "/api/admin/email-test",
  "/api/admin/export",
  "/api/admin/feedback",
  "/api/admin/feedback/:id",
  "/api/admin/items",
  "/api/admin/items/:id",
  "/api/admin/items/:id/publish",
  "/api/admin/items/:id/themes",
  "/api/admin/items/:id/unpublish",
  "/api/admin/items/bulk",
  "/api/admin/items/bulk-delete",
  "/api/admin/kinds",
  "/api/admin/kinds/:id",
  "/api/admin/link/daily/:day",
  "/api/admin/links",
  "/api/admin/links/:id",
  "/api/admin/pictograms/missing",
  "/api/admin/recipes",
  "/api/admin/recipes/:id",
  "/api/admin/snapshot/reload",
  // Cron endpoints (routes/internal.ts, T-0553).
  "/api/internal/combine-dailies/extend",
  "/api/internal/notifications/daily-reminder",
] as const;
