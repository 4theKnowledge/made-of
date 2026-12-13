/**
 * Who the anonymous-account clean-up deletes (T-0589, runbook section 5a),
 * framework and database free so the rules are unit-tested without
 * Postgres. The job itself is ./anon-cleanup.ts.
 *
 * An account is deleted when all of these hold:
 *   - it is anonymous (`user.is_anonymous`, drizzle/0037). A full account
 *     is never touched, however long it sits idle;
 *   - it has no purchase: `user.tier` is still 'free' and it has no
 *     `subscriptions` row in any status (a lapsed subscription still counts
 *     as a purchase);
 *   - nothing it did is newer than IDLE_MONTHS ago: not the user row, a
 *     session, a run, a score, a discovery, a Link run, feedback, a
 *     reaction, a report, a notification choice or a code redemption
 *     (ACTIVITY_SOURCES).
 */

/** How long an anonymous account may sit idle before it goes. */
export const IDLE_MONTHS = 12;

/** The newest activity that still makes an account "idle" is before this. */
export function idleCutoff(now: Date, months = IDLE_MONTHS): Date {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

/**
 * Every table that records something a player did, with the column tying it
 * to the user and the timestamps that count as activity. Plain identifiers:
 * the job builds its SQL from these, and the schema test checks each one
 * against src/db/schema.ts and that no user-tied table is missing.
 */
export interface ActivitySource {
  table: string;
  userColumn: string;
  timeColumns: string[];
  /** Extra filter, SQL over the table's own columns (constant, no input). */
  where?: string;
}

export const ACTIVITY_SOURCES: readonly ActivitySource[] = [
  { table: "session", userColumn: "user_id", timeColumns: ["created_at", "updated_at"] },
  { table: "account", userColumn: "user_id", timeColumns: ["created_at", "updated_at"] },
  {
    table: "combine_runs",
    userColumn: "owner_id",
    timeColumns: ["created_at", "updated_at"],
    where: "owner_kind = 'user'",
  },
  { table: "progress", userColumn: "user_id", timeColumns: ["created_at"] },
  { table: "combine_discoveries", userColumn: "user_id", timeColumns: ["first_found_at"] },
  { table: "link_runs", userColumn: "user_id", timeColumns: ["started_at", "finished_at", "gave_up_at"] },
  { table: "feedback", userColumn: "user_id", timeColumns: ["created_at", "updated_at"] },
  { table: "reactions", userColumn: "user_id", timeColumns: ["created_at", "updated_at"] },
  { table: "reports", userColumn: "user_id", timeColumns: ["created_at"] },
  { table: "notification_prefs", userColumn: "user_id", timeColumns: ["updated_at"] },
  { table: "code_redemptions", userColumn: "user_id", timeColumns: ["redeemed_at"] },
];

/**
 * User-tied tables that are deliberately not activity, and why. The schema
 * test fails on a user-tied table in neither list.
 */
export const NOT_ACTIVITY: Readonly<Record<string, string>> = {
  notification_sends: "Our emails to the player, not something they did.",
  subscriptions: "A purchase, which exempts the account outright.",
  admin_audit: "Admin writes: only admin accounts have them, and those are never anonymous.",
  kb_proposal_batches: "Knowledge-base proposals filed through admin accounts (T-0689), never anonymous.",
  kb_proposals: "Knowledge-base proposals filed and reviewed by admin accounts (T-0689), never anonymous.",
  admin_tokens: "Admin API tokens for the KB MCP (T-0690): minted by admin accounts, never anonymous.",
};

/** The facts the rule needs about one account. */
export interface AccountFacts {
  isAnonymous: boolean;
  tier: string;
  hasSubscription: boolean;
  /** The user row's own timestamps plus every activity timestamp found. */
  activity: ReadonlyArray<Date | null | undefined>;
}

/** True when an account has a purchase: a paid tier or any subscription. */
export function hasPurchase(f: Pick<AccountFacts, "tier" | "hasSubscription">): boolean {
  return f.tier !== "free" || f.hasSubscription;
}

/** The newest activity, or null when there is none at all. */
export function lastActiveAt(activity: AccountFacts["activity"]): Date | null {
  let best: Date | null = null;
  for (const t of activity) if (t && (!best || t > best)) best = t;
  return best;
}

/**
 * The rule. The job's SQL selects exactly these accounts; this is the same
 * rule over plain values, so it can be tested without a database.
 */
export function isCleanupCandidate(f: AccountFacts, cutoff: Date): boolean {
  if (!f.isAnonymous) return false;
  if (hasPurchase(f)) return false;
  const last = lastActiveAt(f.activity);
  return last === null || last < cutoff;
}
