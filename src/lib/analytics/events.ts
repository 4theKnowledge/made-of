// Typed event taxonomy. Each event is a discriminated-union branch whose
// `properties` shape is validated at every `track()` call site. Keep the
// union small and intentional — once a name is emitted into PostHog the
// cohort is forever and the type can't be renamed without migration.

export type AnalyticsEvent =
  /** Landed on /combine?m=daily (T-0427). `src` says which nudge sent them:
   *  a reminder email, a push, the in-app dot, or anything else. */
  {
    name: "combine_daily_deeplink";
    properties: { src: "email" | "push" | "inapp" | "other" };
  }
  /** Opened /link with a `src` (T-0478), e.g. ?src=email from the reminder.
   *  Plain visits aren't sent: page views already count those. */
  | {
      name: "link_daily_deeplink";
      properties: { src: "email" | "push" | "inapp" | "other" };
    }
  /** Finished a Link daily in this visit, solved or given up (T-0478). No
   *  items or route, only how it went. */
  | {
      name: "link_daily_finished";
      properties: { gave_up: boolean; moves: number; over_par: number; hints: number };
    }
  /** Shared a Link result (T-0478). `how` is the share sheet or a copy. */
  | {
      name: "link_shared";
      properties: { daily: boolean; how: "shared" | "copied" };
    };
