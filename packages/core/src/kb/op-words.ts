/**
 * KB proposal ops in plain words (T-0760), for the inbox's "what's waiting"
 * line on the app and the web: `{ "source.add": 2, "evidence.add": 1 }`
 * reads "2 new sources, 1 new evidence".
 */

const WORDS: Record<string, [one: string, many: string]> = {
  "evidence.add": ["new evidence", "new evidence"],
  "evidence.edit": ["evidence edit", "evidence edits"],
  "source.add": ["new source", "new sources"],
  "source.edit": ["source edit", "source edits"],
  "item.add": ["new item", "new items"],
  "item.publish": ["publish", "publishes"],
  "item.rename": ["rename", "renames"],
  "item.text": ["text edit", "text edits"],
  "item.fact_confirm": ["fact confirmed", "facts confirmed"],
  "item.structure": ["tier or kind change", "tier or kind changes"],
  "item.pictogram": ["pictogram", "pictograms"],
  "item.subkind": ["sub-kind", "sub-kinds"],
  "kind.pictogram": ["kind pictogram", "kind pictograms"],
  "kind.text": ["kind description", "kind descriptions"],
  "kind.add": ["new sub-kind", "new sub-kinds"],
  "theme.pictogram": ["theme pictogram", "theme pictograms"],
  "theme.members": ["theme change", "theme changes"],
  "link.add": ["new link", "new links"],
  "link.remove": ["link removal", "link removals"],
  "link.confidence": ["confidence change", "confidence changes"],
  "link.note": ["link note", "link notes"],
  "recipe.add": ["new recipe", "new recipes"],
  "recipe.parts": ["recipe change", "recipe changes"],
  "recipe.label": ["recipe label", "recipe labels"],
  "recipe.reorder": ["recipe reorder", "recipe reorders"],
};

/** "2 new sources" for one op; an op this list doesn't know keeps its name. */
export function opWords(op: string, n: number): string {
  const w = WORDS[op];
  return `${n} ${w ? w[n === 1 ? 0 : 1] : op}`;
}

/** Every op that has any, most first (ties in name order), joined: "2 new sources, 1 publish". */
export function waitingText(ops: Record<string, number>): string {
  return Object.entries(ops)
    .filter(([, n]) => n > 0)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([op, n]) => opWords(op, n))
    .join(", ");
}
