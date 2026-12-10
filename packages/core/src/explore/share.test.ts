import { describe, expect, it } from "vitest";
import { itemSharePayload } from "./share";

describe("itemSharePayload", () => {
  it("links the public item page with the question as text", () => {
    expect(itemSharePayload({ name: "iron ore", slug: "iron-ore" })).toEqual({
      text: "What is iron ore made of?",
      url: "https://madeof.app/i/iron-ore",
      title: "Iron ore · Made Of",
    });
  });

  it("takes another origin without doubling the slash", () => {
    expect(itemSharePayload({ name: "water", slug: "water" }, "https://staging.example/").url).toBe(
      "https://staging.example/i/water",
    );
  });
});
