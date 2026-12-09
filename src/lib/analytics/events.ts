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
  };
