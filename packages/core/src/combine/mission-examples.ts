/**
 * Examples under a "kind" or "ship" mission in the Journey sheet (T-0594):
 * "Make 2 cosmic" lists cosmic things the player already knows. Shared by
 * the web's MissionCard and the server's thin view (the native app), so
 * the two pick the same items and say the same thing.
 *
 * Spoiler rule: examples come only from what the player already has (this
 * run's finds, newest first, then their collection), never from the rest
 * of the kind.
 */
import { KIND } from "../taxonomy";

/** How many examples a mission shows. */
export const MISSION_EXAMPLES_SHOWN = 5;

/** What the helper reads from a mission. */
export interface ExampleMission {
  kind: string;
  target: string | null;
}

/** The ids the player knows, newest first: this run's finds (latest
 *  first), then the collection, each once, keeping only `has` (the run's
 *  theme bundle). */
export function knownNewestFirst(
  found: readonly string[],
  lifetimeKnown: readonly string[],
  has: (id: string) => boolean,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of [...found].reverse().concat(lifetimeKnown)) {
    if (seen.has(id) || !has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Every known example for a kind or ship mission (the caller shows the
 *  first MISSION_EXAMPLES_SHOWN); empty for any other mission. */
export function missionExamples(
  m: ExampleMission,
  known: readonly string[],
  kindOf: (id: string) => string | undefined,
  isFinished: (id: string) => boolean,
): string[] {
  if (m.kind === "kind") return known.filter((id) => kindOf(id) === m.target);
  if (m.kind === "ship") return known.filter(isFinished);
  return [];
}

/** The note under a kind, ship or fresh mission, or null. */
export function missionNote(m: ExampleMission): string | null {
  if (m.kind === "kind") {
    const kind = (KIND as Record<string, string>)[m.target ?? ""]?.toLowerCase() ?? m.target;
    return `Any ${kind} counts, even one you've made before.`;
  }
  if (m.kind === "ship") return "Finished things are made objects nothing else is built from, like bread or a sweater.";
  if (m.kind === "fresh") return "Anything you haven't made yet this run counts.";
  return null;
}

/** Follows the note when there are examples to show. */
export const MISSION_EXAMPLES_LEAD = " Ones you know:";
