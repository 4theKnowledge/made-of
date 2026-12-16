/**
 * Admin routes the app's phone screens use (runbook Phase 4b step 4, T-0604):
 * the review queue (draft and review items), the feedback inbox and site
 * banners. Admin-only (role-checked, `/api/admin/` is exempt from the
 * player route map), so these are not in `routes`; the app imports them as
 * types. The shapes are the routes' own (Drizzle rows as JSON), loose
 * `z.object` because they're admin display data.
 */

import { z } from "zod";
import { Tier } from "./common";
import { FeedbackType } from "./misc";

const Timestamp = z.string();

export const ReviewItemStatus = z.enum(["draft", "review", "live"]);

/** One row of `GET /api/admin/items?status=&q=&tier=&limit=`. */
export const ReviewItemRow = z.object({
  id: z.uuid(),
  name: z.string(),
  tier: Tier,
  kind: z.string(),
  /** The item's sub-kind label, or null (T-0815). */
  subkindLabel: z.string().nullable().optional(),
  status: ReviewItemStatus,
  isCanary: z.boolean(),
  isCombineExcluded: z.boolean(),
  updatedAt: Timestamp,
});

export const ReviewItemsList = {
  response: z.object({ items: z.array(ReviewItemRow) }),
};

/** The item's own row, as `GET /api/admin/items/:id` and the status writes return it. */
export const ReviewItem = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  tier: Tier,
  kind: z.string(),
  /** A sub-kind of `kind`, or null (T-0802, T-0813). */
  subkind: z.string().nullable(),
  firstAppeared: z.string().nullable(),
  symbol: z.string().nullable(),
  fact: z.string(),
  status: ReviewItemStatus,
  isCanary: z.boolean(),
  isCombineExcluded: z.boolean(),
  tags: z.array(z.string()),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});

const ReviewLinkRow = z.object({
  id: z.uuid(),
  recipeId: z.uuid().nullable(),
  itemId: z.uuid().nullable(),
  type: z.enum(["f", "w", "n", "s", "e"]),
  targetItemId: z.uuid(),
});

/** `GET /api/admin/items/:id`: the item, its recipes and links (ids only). */
export const ReviewItemDetail = {
  response: z.object({
    item: ReviewItem,
    recipes: z.array(z.object({ id: z.uuid(), itemId: z.uuid(), label: z.string().nullable(), position: z.number() })),
    recipeLinks: z.array(ReviewLinkRow),
    itemLinks: z.array(ReviewLinkRow),
    incomingLinks: z.array(ReviewLinkRow),
  }),
};

/**
 * `POST /api/admin/items/:id/publish` (to live), `.../unpublish` (to draft)
 * and `PATCH /api/admin/items/:id` (here `{ status: "review" }`).
 */
export const ReviewItemWrite = {
  response: z.object({ item: ReviewItem, invalidatedRuns: z.number().optional() }),
};

export const AdminFeedbackStatus = z.enum(["open", "triaged", "dismissed", "resolved"]);

export const AdminFeedbackEntry = z.object({
  id: z.uuid(),
  type: FeedbackType,
  payload: z.record(z.string(), z.unknown()),
  userId: z.string().nullable(),
  url: z.string().nullable(),
  status: AdminFeedbackStatus,
  adminNote: z.string().nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});

/** `GET /api/admin/feedback`: everything, newest first. */
export const AdminFeedbackList = {
  response: z.object({ entries: z.array(AdminFeedbackEntry) }),
};

/** `PATCH /api/admin/feedback/:id` with `{ status?, adminNote? }`. `DELETE` returns `{ ok: true }`. */
export const AdminFeedbackPatch = {
  body: z.object({ status: AdminFeedbackStatus.optional(), adminNote: z.string().nullable().optional() }),
  response: z.object({ entry: AdminFeedbackEntry }),
};

export const AdminBannerSeverity = z.enum(["info", "warn", "critical"]);
export const AdminBannerStatus = z.enum(["draft", "live", "archived"]);
export const AdminBannerAudience = z.enum(["everyone", "signed_in", "signed_out", "admins_only"]);

export const AdminBanner = z.object({
  id: z.uuid(),
  body: z.string(),
  severity: AdminBannerSeverity,
  status: AdminBannerStatus,
  audience: AdminBannerAudience,
  dismissible: z.boolean(),
  startsAt: Timestamp.nullable(),
  endsAt: Timestamp.nullable(),
  publishedAt: Timestamp.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});

/** `GET /api/admin/banners`: every banner, newest first. */
export const AdminBannersList = {
  response: z.object({ banners: z.array(AdminBanner) }),
};

/** `POST /api/admin/banners`: a new draft (201). `startsAt`/`endsAt` are ISO strings or null. */
export const AdminBannerCreate = {
  body: z.object({
    body: z.string(),
    severity: AdminBannerSeverity.optional(),
    audience: AdminBannerAudience.optional(),
    dismissible: z.boolean().optional(),
    startsAt: z.string().nullable().optional(),
    endsAt: z.string().nullable().optional(),
  }),
  response: z.object({ banner: AdminBanner }),
};

/**
 * `PATCH /api/admin/banners/:id`: any subset of the create fields plus
 * `status`. Going live archives the banner that was live. `DELETE` returns
 * `{ ok: true }`.
 */
export const AdminBannerPatch = {
  body: AdminBannerCreate.body.partial().extend({ status: AdminBannerStatus.optional() }),
  response: z.object({ banner: AdminBanner }),
};
