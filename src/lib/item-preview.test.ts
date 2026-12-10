import { describe, expect, it } from "vitest";
import { itemPreviewBody, itemPreviewMetadata } from "./item-preview";

const water = { slug: "water", name: "Water" };

describe("stealth item preview stub (T-0592)", () => {
  it("carries the title and the item's preview image for og and twitter", () => {
    const m = itemPreviewMetadata(water);
    expect(m.title).toBe("Water · Made Of");
    expect(m.openGraph?.title).toBe("Water · Made Of");
    const og = m.openGraph?.images as { url: string }[];
    expect(og.map((i) => i.url)).toEqual(["/i/water/opengraph-image"]);
    expect(m.twitter).toMatchObject({
      card: "summary_large_image",
      title: "Water · Made Of",
      images: ["/i/water/opengraph-image"],
    });
  });

  it("is never indexed", () => {
    expect(itemPreviewMetadata(water).robots).toEqual({ index: false, follow: false });
  });

  it("holds nothing but the name and slug, even if handed a whole item page", () => {
    const pageItem = {
      ...water,
      fact: "SECRET-FACT",
      recipes: [{ id: "SECRET-RECIPE" }],
      up: [{ item: { slug: "SECRET-UP", name: "SECRET-UP" } }],
      down: [{ item: { slug: "SECRET-DOWN", name: "SECRET-DOWN" } }],
    };
    const out = JSON.stringify([itemPreviewMetadata(pageItem), itemPreviewBody(pageItem)]);
    expect(out).not.toMatch(/SECRET/);
  });

  it("asks the visitor to sign in and comes back to the item", () => {
    const b = itemPreviewBody(water);
    expect(b.heading).toBe("Sign in to see what Water is made of");
    const to = new URL(b.signInHref, "https://madeof.test");
    expect(to.pathname).toBe("/sign-in");
    expect(to.searchParams.get("next")).toBe("/i/water");
  });
});
