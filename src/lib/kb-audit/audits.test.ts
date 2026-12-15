import { describe, expect, it } from "vitest";
import {
  auditCanaries,
  auditConfidence,
  auditDuplicates,
  auditEvidence,
  auditIds,
  auditOrphans,
  auditPictograms,
  auditFacts,
  auditKinds,
  auditPromotions,
  auditReachability,
  auditRecipeShape,
  type AuditInput,
  type AuditItem,
  type AuditLink,
} from "./audits";
import { factRecipeKey } from "@/lib/fact-stamp";

/*
 * A small KB:
 *   big bang (raw)
 *   water  ← f big bang
 *   fire   ← f big bang
 *   steam  ← f water, w fire          (2 parts)
 *   ice    ← f water                  (promote, only recipe)
 *   glacier← f ice                    (promote of a promote-only item: chain)
 *   tomato / tomatoes                 (similar names)
 *   kettle ← f water, w fire          (same recipe as steam)
 *   draft  (draft, random id)
 * Item-level: water n fire (debated, contradicted), canary fire f ice.
 */
let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const item = (name: string, extra: Partial<AuditItem> = {}): AuditItem => ({
  id: `v5-${name}`,
  slug: name.replace(/ /g, "-"),
  name,
  tier: "M",
  kind: "substance",
  status: "live",
  isCanary: false,
  isCombineExcluded: false,
  pictogram: null,
  ...extra,
});

function fixture(): AuditInput {
  const names = ["big bang", "water", "fire", "steam", "ice", "glacier", "tomato", "tomatoes", "kettle"];
  const items = [...names.map((nm) => item(nm)), item("draft", { id: "random-id", status: "draft" })];
  items.find((i) => i.name === "water")!.pictogram = '<circle class="b" cx="16" cy="16" r="8"/>';
  items.find((i) => i.name === "fire")!.pictogram = "<script>alert(1)</script>";
  const I = (nm: string) => `v5-${nm}`;
  const recipes: AuditInput["recipes"] = [];
  const links: AuditLink[] = [];
  const recipe = (out: string, parts: Array<[AuditLink["type"], string]>) => {
    const rid = id();
    recipes.push({ id: rid, itemId: I(out), position: recipes.filter((r) => r.itemId === I(out)).length });
    for (const [type, p] of parts) {
      links.push({ id: id(), type, recipeId: rid, itemId: null, targetItemId: I(p), confidence: "established", isCanary: false });
    }
    return rid;
  };
  recipe("water", [["f", "big bang"]]);
  recipe("fire", [["f", "big bang"]]);
  recipe("steam", [["f", "water"], ["w", "fire"]]);
  recipe("ice", [["f", "water"]]);
  recipe("glacier", [["f", "ice"]]);
  recipe("tomato", [["f", "water"], ["w", "fire"], ["s", "big bang"]]);
  recipe("tomatoes", [["f", "tomato"], ["f", "tomatoes"]]);
  recipe("kettle", [["f", "water"], ["w", "fire"]]);
  const itemLink = (type: AuditLink["type"], from: string, to: string, extra: Partial<AuditLink> = {}): AuditLink => {
    const l: AuditLink = { id: id(), type, recipeId: null, itemId: I(from), targetItemId: I(to), confidence: "established", isCanary: false, ...extra };
    links.push(l);
    return l;
  };
  const debated = itemLink("n", "water", "fire", { confidence: "debated" });
  const contradicted = itemLink("n", "steam", "fire");
  const canary = itemLink("f", "fire", "ice", { isCanary: true });
  itemLink("e", "glacier", "ice");

  const steamWater = links.find((l) => l.targetItemId === I("water") && l.recipeId === recipes[2].id)!;
  const evidence: AuditInput["evidence"] = [
    { id: id(), linkId: steamWater.id, stance: "supports", sourceIds: ["s1"] },
    { id: id(), linkId: contradicted.id, stance: "supports", sourceIds: ["s1", "s2"] },
    { id: id(), linkId: contradicted.id, stance: "contradicts", sourceIds: [] },
    { id: id(), linkId: canary.id, stance: "supports", sourceIds: ["s2"] },
  ];
  void debated;
  const all = new Set(items.filter((i) => i.status === "live").map((i) => i.id));
  all.add("random-id");
  return {
    items,
    recipes,
    links,
    evidence,
    sources: [
      { id: "s1", code: "src:a-2000", url: "https://a.test" },
      { id: "s2", code: "src:b-2001", url: null },
    ],
    themes: [
      { code: "everything", label: "Everything", isPublished: true },
      { code: "kitchen", label: "Kitchen", isPublished: false },
    ],
    members: new Map([
      ["everything", all],
      ["kitchen", new Set([I("steam"), I("water")])],
    ]),
    kinds: new Map([["substance", null]]),
    idForSlug: (slug) => (slug === "draft" ? "v5-draft" : `v5-${slug.replace(/-/g, " ")}`),
    invariants: { orphans: [{ id: "random-id", name: "draft", tier: "M", kind: "substance" }], deadEndRaws: [] },
  };
}

const codes = (r: { findings: Array<{ code: string }> }) => r.findings.map((f) => f.code);
const count = (r: { findings: Array<{ code: string }> }, code: string) => codes(r).filter((c) => c === code).length;

describe("KB audits", () => {
  it("evidence: unevidenced links, single sources, sourceless entries, url-less sources; canaries left out", () => {
    const r = auditEvidence(fixture());
    expect(count(r, "single_source")).toBe(1); // steam f water
    expect(count(r, "evidence_without_source")).toBe(1); // the contradicting entry
    expect(count(r, "source_without_url")).toBe(1);
    expect(r.findings.some((f) => f.message.includes("fire f ice"))).toBe(false);
    expect(r.summary.withEvidence).toBe(2);
  });

  it("confidence: debated links and confident links that are contradicted", () => {
    const r = auditConfidence(fixture());
    expect(codes(r).sort()).toEqual(["contradicted_but_confident", "low_confidence"]);
  });

  it("promotions: promotes, promote-only items and chains", () => {
    const r = auditPromotions(fixture());
    // water, fire (from big bang), ice, glacier
    expect(count(r, "promote")).toBe(4);
    expect(r.findings.filter((f) => f.code === "promote_only").map((f) => f.item?.name).sort()).toEqual([
      "fire",
      "glacier",
      "ice",
      "water",
    ]);
    expect(r.findings.filter((f) => f.code === "promote_chain").map((f) => f.item?.name).sort()).toEqual([
      "glacier",
      "ice",
    ]);
    // tomatoes' recipe collapses to one part by self-reference: not playable
    expect(r.summary.recipes).toBe(7);
  });

  it("promotions in a theme count only recipes whose parts are all members", () => {
    const r = auditPromotions(fixture(), { theme: "kitchen" });
    expect(r.summary.recipes).toBe(0); // steam needs fire, outside kitchen
  });

  it("reachability: unbuildable members and members that aren't live", () => {
    const r = auditReachability(fixture(), { theme: "kitchen" });
    expect(count(r, "unbuildable_member") + count(r, "theme_orphan")).toBeGreaterThan(0);
    const all = auditReachability(fixture());
    expect(count(all, "member_not_live")).toBe(1);
    expect((all.summary.themes as unknown[]).length).toBe(1); // published only
  });

  it("orphans: invariant orphans (draft as info) and live items in no theme", () => {
    const input = fixture();
    input.members.get("everything")!.delete("v5-kettle");
    const r = auditOrphans(input);
    expect(r.findings.find((f) => f.code === "no_path_to_big_bang")?.severity).toBe("info");
    expect(r.findings.filter((f) => f.code === "no_theme").map((f) => f.item?.name)).toEqual(["kettle"]);
  });

  it("duplicates: plural names and identical recipes", () => {
    const r = auditDuplicates(fixture());
    expect(r.findings.find((f) => f.code === "similar_names")?.message).toContain("tomato");
    const same = r.findings.find((f) => f.code === "same_recipe");
    expect(same?.message).toMatch(/makes (steam|kettle|tomato)/);
  });

  it("pictograms: rejected markup, missing pictograms and kinds", () => {
    const r = auditPictograms(fixture());
    expect(r.findings.find((f) => f.code === "pictogram_rejected")?.item?.name).toBe("fire");
    expect(count(r, "kind_without_pictogram")).toBe(1);
    expect(count(r, "no_pictogram")).toBe(7);
  });

  it("pictograms: an element with a symbol is not missing a pictogram", () => {
    const input = fixture();
    input.items.find((i) => i.name === "ice")!.symbol = "Ic";
    expect(count(auditPictograms(input), "no_pictogram")).toBe(6);
  });

  it("facts: missing, never stamped, stale and current (T-0788)", () => {
    const input = fixture();
    const byName = (nm: string) => input.items.find((i) => i.name === nm)!;
    const linksOf = (nm: string) => {
      const rids = new Set(input.recipes.filter((r) => r.itemId === byName(nm).id).map((r) => r.id));
      return input.links.filter((l) => (l.recipeId && rids.has(l.recipeId)) || l.itemId === byName(nm).id);
    };
    for (const it of input.items) it.fact = `About ${it.name}.`;
    byName("ice").fact = "";
    byName("steam").factRecipeKey = factRecipeKey(linksOf("steam"));
    // Kettle's fact was written against a recipe it no longer has.
    byName("kettle").factRecipeKey = factRecipeKey([{ recipeId: "old", type: "f", targetItemId: "v5-water", isCanary: false }]);
    const r = auditFacts(input);
    expect(r.findings.find((f) => f.code === "fact_missing")?.item?.name).toBe("ice");
    expect(r.findings.filter((f) => f.code === "fact_stale").map((f) => f.item?.name)).toEqual(["kettle"]);
    expect(r.summary.current).toBe(1);
    expect(count(r, "fact_unstamped")).toBeGreaterThan(0);
  });

  it("kinds: undescribed kinds, a sub-kind as a kind, mismatched and missing sub-kinds (T-0802)", () => {
    const input = fixture();
    const byName = (nm: string) => input.items.find((i) => i.name === nm)!;
    input.kindRows = [
      { code: "substance", label: "Substance", description: "A material.", parent: null },
      { code: "tool", label: "Tool", description: null, parent: null },
      { code: "liquid", label: "Liquid", description: "Runs.", parent: "substance" },
      { code: "kitchen", label: "Kitchen", description: "Kitchen tools.", parent: "tool" },
    ];
    for (const it of input.items) it.kind = "substance";
    byName("water").subkind = "liquid";
    byName("steam").subkind = "kitchen"; // a tool's sub-kind on a substance
    byName("kettle").kind = "liquid"; // a sub-kind as the kind
    const r = auditKinds(input);
    expect(r.findings.filter((f) => f.code === "kind_undescribed").map((f) => f.detail?.kind)).toEqual(["tool"]);
    expect(r.findings.find((f) => f.code === "subkind_mismatch")?.item?.name).toBe("steam");
    expect(r.findings.find((f) => f.code === "kind_is_subkind")?.item?.name).toBe("kettle");
    const unset = r.findings.filter((f) => f.code === "no_subkind").map((f) => f.item?.name);
    expect(unset).toContain("ice");
    expect(unset).not.toContain("water");
    expect(r.summary.itemsBySubkind).toMatchObject({ liquid: 1 });
  });

  it("canaries: evidence on a canary is flagged; item-level is fine", () => {
    const r = auditCanaries(fixture());
    expect(codes(r)).toEqual(["canary_has_evidence"]);
    expect(r.summary.canaryLinks).toBe(1);
  });

  it("recipe shape: self-reference, recipe-scoped s, item-level f/w/e", () => {
    const r = auditRecipeShape(fixture());
    expect(codes(r).sort()).toEqual(["item_level_fwe", "recipe_scoped_s", "self_reference"]);
  });

  it("ids: items whose id isn't the slug's UUIDv5", () => {
    const r = auditIds(fixture());
    expect(r.findings.map((f) => f.item?.name)).toEqual(["draft"]);
  });
});
