/**
 * Export one Combine theme's bundle inputs (theme meta, recipes, item views)
 * to a JSON file, for the mission simulator (T-0839). Read-only: every
 * select runs in a READ ONLY transaction, so it is safe against prod.
 *
 *   DATABASE_URL=… npx tsx scripts/export-theme-snapshot.ts <out.json> [theme]
 *
 * The output holds KB content: keep it out of the repo (the scratchpad).
 */
import { writeFileSync } from "node:fs";
import { getDb } from "../src/db/client";
import { loadRowsFromDb } from "../src/graph/load";
import { buildSnapshot } from "../src/graph/snapshot";
import { buildThemeBundle } from "../src/combine/data";
import type { ThemeKey } from "@made-of/core/combine/types";

async function main() {
  const out = process.argv[2];
  const theme = (process.argv[3] ?? "everything") as ThemeKey;
  if (!out) throw new Error("usage: export-theme-snapshot.ts <out.json> [theme]");
  const rows = await getDb().transaction((tx) => loadRowsFromDb({ executor: tx }), { accessMode: "read only" });
  const bundle = buildThemeBundle(buildSnapshot(rows), theme);
  writeFileSync(out, JSON.stringify({ theme, meta: bundle.theme, recipes: bundle.recipes, items: [...bundle.items.entries()] }));
  const subkinds = [...bundle.items.values()].filter((it) => it.subkind).length;
  console.log(`${theme}: ${bundle.items.size} items (${subkinds} with a sub-kind), ${bundle.recipes.length} recipes, ${bundle.base.length} base`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
