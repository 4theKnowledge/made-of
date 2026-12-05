/**
 * Daily config: the singleton settings for Combine's daily puzzle.
 *
 * Every daily is won by making every item on a per-day, server-generated
 * core find list (`manifest`). Optional bonus items (T-0383) add score.
 * The concrete lists are built at schedule time by the solver and frozen
 * onto each day's payload.
 *
 * The old guest-of-the-day injection (`guestIngredient`) was removed in
 * T-0382: once the daily age cap went away it only duplicated recipes
 * that were already in the bundle. Stored configs that still carry it
 * are accepted and the field is dropped.
 */

export interface DailyConfig {
  /** Find-list config (T-0237). Absent = the daily is disabled (players
   *  see "Check back tomorrow").
   *
   *  The concrete per-day list is built at schedule-build time by the
   *  solver (T-0242) from `pool`'s members, respecting pins, and frozen
   *  onto `DailyPayload.manifest`. Mid-week admin edits don't shift
   *  already-scheduled days.
   *
   *  Daily-only. Endless and fast never read this field. */
  manifest?: {
    /** Optional target filter: a `combine_themes.code` whose membership
     *  limits which items can appear on the find list. Omitted = the daily
     *  theme's own membership (the common case). The API handler checks
     *  the code exists. */
    pool?: string;
    /** Core size: items the player must find to win. 1–12. */
    size: number;
    /** Bonus size (T-0383): extra, harder items that add score when found
     *  but aren't needed to win. 0–6; default 0 (no bonus row). */
    bonusSize?: number;
    /** Admin-pinned item ids. Length ≤ `size`, unique. Pins are placed
     *  first; the generator fills the rest from the pool. Each pin is
     *  validated for reachability at save-time (admin API) and at
     *  schedule-build time (payload builder). */
    pins?: string[];
    /** Dealer weight multiplier for tiles that are direct partners of
     *  unfound manifest items (`1 + partnerBias` on the dealer pass).
     *  0 disables the bias. Range [0, 2]; default 0.3. */
    partnerBias?: number;
  };
}

/** Admin-surface default when creating a theme without daily tuning.
 *  Deliberately empty — a theme opts in by setting fields. */
export const DEFAULT_DAILY_CONFIG: DailyConfig = {};

/** Default manifest size when the admin opts in without specifying one. */
export const DEFAULT_MANIFEST_SIZE = 8;
/** Default dealer partner-bias multiplier for unfound manifest items. */
export const DEFAULT_MANIFEST_PARTNER_BIAS = 0.3;
/** Default bonus-row size when the admin opts in without specifying one. */
export const DEFAULT_MANIFEST_BONUS_SIZE = 3;
/** Upper bound on the bonus row. */
export const MAX_MANIFEST_BONUS_SIZE = 6;

/** Validate a candidate dailyConfig payload (admin API or seed). Returns a
 *  normalised shape or null if the payload is empty / falsy. Throws on
 *  malformed input. Caller handles the error → HTTP mapping. */
export function normaliseDailyConfig(raw: unknown): DailyConfig | null {
  if (raw == null) return null;
  if (typeof raw !== "object") throw new Error("dailyConfig must be an object");
  const out: DailyConfig = {};
  const r = raw as Record<string, unknown>;
  // `guestIngredient` (removed in T-0382) is ignored if present.
  if (r.manifest != null) {
    if (typeof r.manifest !== "object") {
      throw new Error("dailyConfig.manifest must be an object");
    }
    const m = r.manifest as Record<string, unknown>;
    if (m.pool != null && (typeof m.pool !== "string" || m.pool.length === 0)) {
      throw new Error("dailyConfig.manifest.pool must be a non-empty string when set");
    }
    const size =
      m.size == null ? DEFAULT_MANIFEST_SIZE : Number(m.size);
    if (!Number.isInteger(size) || size < 1 || size > 12) {
      throw new Error("dailyConfig.manifest.size must be an integer in [1, 12]");
    }
    let pins: string[] | undefined;
    if (m.pins != null) {
      if (!Array.isArray(m.pins)) {
        throw new Error("dailyConfig.manifest.pins must be an array of item ids");
      }
      pins = [];
      for (const p of m.pins) {
        if (typeof p !== "string" || p.length === 0) {
          throw new Error("dailyConfig.manifest.pins entries must be non-empty strings");
        }
        pins.push(p);
      }
      if (pins.length > size) {
        throw new Error(
          `dailyConfig.manifest.pins length (${pins.length}) exceeds size (${size})`,
        );
      }
      if (new Set(pins).size !== pins.length) {
        throw new Error("dailyConfig.manifest.pins must be unique");
      }
    }
    let partnerBias = DEFAULT_MANIFEST_PARTNER_BIAS;
    if (m.partnerBias != null) {
      const pb = Number(m.partnerBias);
      if (!Number.isFinite(pb) || pb < 0 || pb > 2) {
        throw new Error("dailyConfig.manifest.partnerBias must be a number in [0, 2]");
      }
      partnerBias = pb;
    }
    let bonusSize = 0;
    if (m.bonusSize != null) {
      bonusSize = Number(m.bonusSize);
      if (!Number.isInteger(bonusSize) || bonusSize < 0 || bonusSize > MAX_MANIFEST_BONUS_SIZE) {
        throw new Error(
          `dailyConfig.manifest.bonusSize must be an integer in [0, ${MAX_MANIFEST_BONUS_SIZE}]`,
        );
      }
    }
    out.manifest = { size, partnerBias };
    if (typeof m.pool === "string") out.manifest.pool = m.pool;
    if (bonusSize > 0) out.manifest.bonusSize = bonusSize;
    if (pins && pins.length > 0) out.manifest.pins = pins;
  }
  return Object.keys(out).length ? out : null;
}
