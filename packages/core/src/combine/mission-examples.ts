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

/**
 * How a mission names a kind (T-0679): one and many, so titles read
 * "Make 2 living things", "Make an element", "Make 2 kinds of energy". A
 * kind added in admin without an entry here reads "<label> thing(s)".
 */
const KIND_NOUN: Record<string, { one: string; many: string; a?: string }> = {
  cosmic: { one: "cosmic thing", many: "cosmic things" },
  element: { one: "element", many: "elements", a: "an" },
  mineral: { one: "mineral", many: "minerals" },
  living: { one: "living thing", many: "living things" },
  substance: { one: "substance", many: "substances" },
  food: { one: "food", many: "foods" },
  energy: { one: "kind of energy", many: "kinds of energy" },
  part: { one: "part", many: "parts" },
  object: { one: "object", many: "objects", a: "an" },
  tool: { one: "tool", many: "tools" },
  place: { one: "place", many: "places" },
  information: { one: "piece of information", many: "pieces of information" },
  // Sub-kinds (T-0802, content rules 2.2).
  plant: { one: "plant", many: "plants" },
  animal: { one: "animal", many: "animals", a: "an" },
  fungus: { one: "fungus", many: "fungi" },
  microbe: { one: "microbe", many: "microbes" },
  lineage: { one: "branch of life", many: "branches of life" },
  produce: { one: "fresh food", many: "fresh foods" },
  ingredient: { one: "ingredient", many: "ingredients", a: "an" },
  dish: { one: "dish", many: "dishes" },
  baking: { one: "baked good", many: "baked goods" },
  sweet: { one: "sweet", many: "sweets" },
  drink: { one: "drink", many: "drinks" },
  metal: { one: "metal", many: "metals" },
  plastic: { one: "plastic or rubber", many: "plastics or rubbers" },
  fibre: { one: "fibre, fabric or paper", many: "fibres, fabrics or papers" },
  "natural-material": { one: "natural material", many: "natural materials" },
  "building-material": { one: "building material", many: "building materials" },
  coating: { one: "paint, ink or glue", many: "paints, inks or glues" },
  biomolecule: { one: "biomolecule", many: "biomolecules" },
  chemical: { one: "chemical", many: "chemicals" },
  "chip-material": { one: "chip material", many: "chip materials" },
  clothing: { one: "thing to wear", many: "things to wear" },
  furniture: { one: "piece of furniture", many: "pieces of furniture" },
  vehicle: { one: "vehicle", many: "vehicles" },
  toy: { one: "toy or game", many: "toys or games" },
  celebration: { one: "party thing", many: "party things" },
  sport: { one: "piece of sports kit", many: "pieces of sports kit" },
  instrument: { one: "musical instrument", many: "musical instruments" },
  container: { one: "container", many: "containers" },
  device: { one: "device", many: "devices" },
  stationery: { one: "piece of stationery", many: "pieces of stationery" },
  art: { one: "work of art", many: "works of art" },
  household: { one: "household thing", many: "household things" },
  "kitchen-home": { one: "kitchen or home tool", many: "kitchen or home tools" },
  "hand-tool": { one: "hand tool", many: "hand tools" },
  machine: { one: "machine", many: "machines" },
  "science-tool": { one: "science tool", many: "science tools" },
  "farm-tool": { one: "farm or building tool", many: "farm or building tools" },
  "body-part": { one: "body part", many: "body parts" },
  "electronic-part": { one: "electronic part", many: "electronic parts", a: "an" },
  component: { one: "component", many: "components" },
  rock: { one: "rock or mineral", many: "rocks or minerals" },
  ore: { one: "ore", many: "ores", a: "an" },
  gem: { one: "gem", many: "gems" },
  fluid: { one: "natural fluid", many: "natural fluids" },
  building: { one: "building", many: "buildings" },
  works: { one: "industrial site", many: "industrial sites", a: "an" },
  infrastructure: { one: "piece of infrastructure", many: "pieces of infrastructure" },
  outdoor: { one: "outdoor place", many: "outdoor places", a: "an" },
};

function kindNoun(kind: string | null): { one: string; many: string; a: string } {
  const k = kind ?? "";
  const n = KIND_NOUN[k];
  if (n) return { ...n, a: n.a ?? "a" };
  const label = ((KIND as Record<string, string>)[k] ?? (k || "")).toLowerCase();
  const one = label ? `${label} thing` : "thing";
  return { one, many: `${one}s`, a: "a" };
}

/** A level focus's name (T-0839): its kind's plural, capitalised
 *  ("Dishes", "Kitchen or home tools"), the noun the kind cards use. */
export function focusName(code: string): string {
  const many = kindNoun(code).many;
  return many.charAt(0).toUpperCase() + many.slice(1);
}

/** "2 elements" or "an element". */
function count(n: number, noun: { one: string; many: string; a: string }): string {
  return n === 1 ? `${noun.a} ${noun.one}` : `${n} ${noun.many}`;
}

/** What missionTitle reads from a mission. */
export interface TitledMission extends ExampleMission {
  need: number;
}

/**
 * A mission's title, the same on the web and in the app (T-0679), short
 * enough for the mission button. `fresh` is "Discover": the game calls a
 * first make in a game a discovery (its sparkle and sound, and "new
 * discoveries" on the result sheet), which is what it counts.
 */
export function missionTitle(m: TitledMission, nameOf: (id: string) => string | undefined): string {
  if (m.kind === "make") return `Make ${(m.target && nameOf(m.target)) || "something"}`;
  if (m.kind === "kind") return `Make ${count(m.need, kindNoun(m.target))}`;
  if (m.kind === "ship") return `Make ${count(m.need, { one: "finished thing", many: "finished things", a: "a" })}`;
  if (m.kind === "chain") return "Make a chain";
  return m.need === 1 ? "Discover something" : `Discover ${m.need} things`;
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
  /** The item's kind, or its kind and sub-kind (T-0802). */
  kindOf: (id: string) => string | readonly (string | undefined)[] | undefined,
  isFinished: (id: string) => boolean,
): string[] {
  if (m.kind === "kind") {
    return known.filter((id) => {
      const k = kindOf(id);
      if (!m.target) return false;
      return typeof k === "string" ? k === m.target : !!k && k.includes(m.target);
    });
  }
  if (m.kind === "ship") return known.filter(isFinished);
  return [];
}

/** The note under a kind, ship or fresh mission, or null. */
export function missionNote(m: ExampleMission): string | null {
  if (m.kind === "kind") {
    return `Any ${kindNoun(m.target).one} counts, even one you've made before.`;
  }
  if (m.kind === "ship") return "Finished things are made objects nothing else is built from, like bread or a sweater.";
  if (m.kind === "fresh") return "Anything you haven't made yet this game counts, even if you've made it in another game.";
  return null;
}

/** Follows the note when there are examples to show. */
export const MISSION_EXAMPLES_LEAD = " Ones you know:";
