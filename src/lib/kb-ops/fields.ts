/**
 * Field normalisers shared by the admin routes and the knowledge-base
 * proposal operations (T-0689, KB playbook G11), so a value an admin types
 * and a value an approved proposal writes are cleaned the same way.
 */

import { parseYear } from "@/data/load";
import { sanitisePictogram } from "@made-of/core/pictograms/sanitise";

/** Item names are stored trimmed and lowercase. */
export const normaliseName = (v: string): string => v.trim().toLowerCase();

/** A trimmed string, or null when empty. */
export const trimOrNull = (v: string | null | undefined): string | null => {
  const t = typeof v === "string" ? v.trim() : "";
  return t ? t : null;
};

/** `firstAppeared` as stored, with the years-ago number the graph sorts by. */
export function firstAppearedFields(v: string | null | undefined): {
  firstAppeared: string | null;
  firstAppearedYa: number | null;
} {
  const firstAppeared = trimOrNull(v);
  const parsed = parseYear(firstAppeared);
  return { firstAppeared, firstAppearedYa: parsed ? Math.round(parsed.ya) : null };
}

/** A pictogram as stored: sanitised SVG inner markup, or null to clear it
 *  (null or blank). `errors` when the sanitiser refuses it. */
export function pictogramValue(
  raw: unknown,
): { ok: true; value: string | null } | { ok: false; errors: string[] } {
  if (raw === null || (typeof raw === "string" && raw.trim() === "")) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, errors: ["expected a string or null"] };
  const result = sanitisePictogram(raw);
  return result.ok ? { ok: true, value: result.value } : { ok: false, errors: result.errors };
}
