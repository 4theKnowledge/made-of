/**
 * Miscellaneous player-facing routes (T-0498): banners, feedback, health,
 * version, unsubscribe, pictograms and the sign-in request.
 *
 * Strict where a field could carry personal data or admin-only state
 * (banners must not ship their audience, window or status; feedback must
 * not echo who sent it). Pictograms are display data.
 */

import { z } from "zod";
import type { RouteMap } from "./route";
import { NotificationChannel, NotificationKind } from "./account";

export const BannerActive = {
  /** At most one live banner in its window and meant for this caller. */
  response: z.strictObject({
    banner: z
      .strictObject({
        id: z.uuid(),
        body: z.string(),
        severity: z.enum(["info", "warn", "critical"]),
        dismissible: z.boolean(),
      })
      .nullable(),
  }),
};

export const FeedbackType = z.enum(["suggest_item", "suggest_recipe", "report", "other"]);

export const FeedbackPost = {
  /**
   * The minimum per type: `suggest_item` needs `payload.name`;
   * `suggest_recipe` needs `payload.inputs` (string[], signed in only);
   * `report` needs one of `note`, `recipeId`, `itemId`; `other` needs `note`.
   * Unknown payload keys are dropped, strings trimmed and capped.
   */
  body: z.object({
    type: FeedbackType,
    payload: z.record(z.string(), z.unknown()),
    url: z.string().optional(),
  }),
  /** 201. */
  response: z.strictObject({ ok: z.literal(true), id: z.uuid() }),
};

export const Health = { response: z.strictObject({ ok: z.literal(true) }) };

export const Version = {
  /** The deployed commit SHA, or "dev". */
  response: z.strictObject({ version: z.string().min(1) }),
};

export const Unsubscribe = {
  /** Signed link params: user id, kind, channel, HMAC signature. */
  query: z.strictObject({ u: z.string(), k: NotificationKind, c: NotificationChannel, s: z.string() }),
  /** 200 for the RFC 8058 one-click body; the confirm form gets a 303 back to the page. */
  response: z.strictObject({ ok: z.literal(true) }),
};

const Pictogram = {
  /** SVG inner markup, or null (the item has none, or isn't live). */
  response: z.object({ svg: z.string().nullable() }),
};

export const SignInRequest = {
  body: z.object({
    email: z.email(),
    invite: z.string().optional(),
    callbackURL: z.string().optional(),
  }),
  response: z.strictObject({ ok: z.literal(true) }),
};

export const miscRoutes = {
  "GET /api/banners/active": {
    auth: "optional",
    ...BannerActive,
    notes: "Audience (everyone / signed_in / signed_out / admins_only) is matched against the caller's session.",
  },
  "POST /api/feedback": {
    auth: "optional",
    ...FeedbackPost,
    limiter: "reports",
    notes: "201 on success. suggest_recipe is 401 signed out. Limited per user when signed in, else per IP.",
  },
  "GET /api/health": { auth: "none", ...Health },
  "GET /api/version": { auth: "none", ...Version },
  "POST /api/notifications/unsubscribe": {
    auth: "none",
    ...Unsubscribe,
    limiter: "notifications",
    notes:
      "The signature is the auth. Body is the form string `List-Unsubscribe=One-Click` (200 JSON) or anything else (303 redirect). 400 on a bad or missing signature. No GET, on purpose.",
  },
  "GET /api/pictograms/item/[name]": {
    auth: "none",
    ...Pictogram,
    notes: "Keyed by item name (URL-encoded). Live items only. Cache-Control public + ETag.",
  },
  "GET /api/pictograms/kind/[code]": {
    auth: "none",
    ...Pictogram,
    notes: "Keyed by kind code. Cache-Control public + ETag.",
  },
  "POST /api/sign-in/request": {
    auth: "none",
    ...SignInRequest,
    notes:
      "Sends a magic link (dev: captured, never mailed). 400 on a missing, non-string or malformed email (the route applies Better Auth's `z.email()` rule itself, whatever INVITES_REQUIRED says), or a new email without a valid invite when INVITES_REQUIRED=1. Better Auth 4xx errors (e.g. its rate limit) pass through with their status; only a send failure is 500.",
  },
} satisfies RouteMap;
