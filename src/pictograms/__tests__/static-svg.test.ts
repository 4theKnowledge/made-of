import { describe, expect, it } from "vitest";
import { inlinePictogramClasses, pictogramSvg } from "../static-svg";

describe("inlinePictogramClasses", () => {
  it("bakes each known class into attributes", () => {
    const out = inlinePictogramClasses('<path class="k" d="M0 0"/><rect class="b" x="1"/>');
    expect(out).toBe(
      '<path fill="#111417" d="M0 0"/><rect fill="#fff" stroke="#111417" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" x="1"/>',
    );
  });
  it("drops unknown classes and leaves unclassed elements alone", () => {
    expect(inlinePictogramClasses('<path class="zz" d="M0 0"/>')).toBe('<path d="M0 0"/>');
    expect(inlinePictogramClasses('<circle r="2"/>')).toBe('<circle r="2"/>');
  });
});

describe("pictogramSvg", () => {
  it("wraps the markup in a standalone 32x32 svg", () => {
    expect(pictogramSvg('<path class="l" d="M1 1"/>', 64)).toMatch(
      /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 32 32" width="64" height="64"><path fill="none"/,
    );
  });
});
