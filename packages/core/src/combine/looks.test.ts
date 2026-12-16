import { describe, expect, it } from "vitest";
import { boardEdges, boardJoins, CLASSIC_FX, fitSize, studHeight, JIGSAW_DEPTH, jigsawEdges, neighbourMask, SIDE_E, SIDE_N, SIDE_S, SIDE_W, jigsawPath, LOOK_IDS, LOOK_TIERS, LOOKS, lookFor, lookFx, lookPalette, mosaicLead, mosaicPanes, mosaicShades, phaseFor, tierStyle, tiltFor } from "./looks";

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** CIE L*a*b* (D65) and the CIE76 distance between two colours. */
const lab = (hex: string) => {
  const [r, g, b] = rgb(hex).map(lin);
  const xyz = [
    (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047,
    0.2126 * r + 0.7152 * g + 0.0722 * b,
    (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883,
  ].map((t) => (t > 216 / 24389 ? Math.cbrt(t) : (841 / 108) * t + 4 / 29));
  return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])];
};
const distance = (a: string, b: string) => {
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

describe("Combine looks (T-0797)", () => {
  it("tierStyle: Classic is today's tile; Neon lights each tier in its accent", () => {
    expect(tierStyle(lookFor("classic"), "M")).toMatchObject({ fill: "#F5C96B", ink: "#111417", paper: "#fff", shadow: "2px 2px 0 #111417" });
    const n = tierStyle(lookFor("neon"), "C");
    expect(n.edge).toBe(n.ink);
    expect(n.shadow).toBe(`0 0 8px ${n.ink}`);
    expect(tierStyle(lookFor("soft"), "F").shadow).toBe("none");
  });

  it("tiltFor: none without a tilt; fixed per item and within the look's range", () => {
    expect(tiltFor(lookFor("classic"), "iron")).toBe(0);
    const st = lookFor("stickers");
    const tilts = ["iron", "water", "carbon", "salt", "rock", "star"].map((s) => tiltFor(st, s));
    expect(tiltFor(st, "iron")).toBe(tilts[0]);
    for (const t of tilts) expect(Math.abs(t)).toBeLessThanOrEqual(st.tilt!);
    expect(new Set(tilts).size).toBeGreaterThan(3);
  });

  it("Stickers: a white edge and a soft shadow", () => {
    const s = tierStyle(lookFor("stickers"), "N");
    expect(s.edge).toBe("#FFFFFF");
    expect(s.shadow).toBe("0 2px 4px rgba(0,0,0,0.3)");
  });

  it("lookFx: Classic moves as today's board; a look overrides only what it sets", () => {
    expect(lookFx(lookFor("classic"))).toEqual({ place: "drop", burst: "none", halo: "ink", crumble: "crumble", shimmer: false });
    expect(lookFx(lookFor("holo"))).toMatchObject({ shimmer: true, burst: "sparkle", crumble: "crumble" });
    for (const look of LOOKS) expect(Object.keys(lookFx(look)).sort()).toEqual(Object.keys(CLASSIC_FX).sort());
  });

  it("lookPalette gives six colours; phaseFor is stable and in 0..1", () => {
    expect(lookPalette(lookFor("candy"))).toHaveLength(6);
    expect(phaseFor("iron")).toBe(phaseFor("iron"));
    for (const s of ["iron", "water", "salt"]) {
      expect(phaseFor(s)).toBeGreaterThanOrEqual(0);
      expect(phaseFor(s)).toBeLessThan(1);
    }
  });

  it("mosaicPanes: sixteen panes that tile the box, fixed per seed, different across seeds", () => {
    const a = mosaicPanes(0.42);
    expect(a).toHaveLength(16);
    expect(mosaicPanes(0.42)).toBe(a);
    expect(JSON.stringify(mosaicPanes(0.1))).not.toBe(JSON.stringify(a));
    // Shoelace areas add up to the whole box: no gaps, no overlaps.
    const area = (p: [number, number][]) => Math.abs(p.reduce((s, [x, y], i) => s + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0)) / 2;
    expect(a.reduce((s, p) => s + area(p.points), 0)).toBeCloseTo(10000, 3);
    for (const p of a) {
      expect(p.shade).toBeGreaterThanOrEqual(0);
      expect(p.shade).toBeLessThan(5);
    }
  });

  it("mosaicShades: five shades with the fill in the middle", () => {
    const s = mosaicShades("#B48CE8");
    expect(s).toHaveLength(5);
    expect(s[2]).toBe("#b48ce8");
  });

  it("mosaicLead: a deep shade of the tier colour, well apart from the ink", () => {
    for (const t of LOOK_TIERS) {
      const fill = lookFor("stained-glass").fill[t];
      expect(contrast(mosaicLead(fill), "#0D0D0D")).toBeGreaterThan(1.5);
      expect(contrast(mosaicLead(fill), fill)).toBeGreaterThan(1.8);
    }
  });

  it("jigsawPath: a reached side moves out, its knob stays where the square puts it (T-0809)", () => {
    const pts = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    const plain = pts(jigsawPath(100, [0, 1, 0, 0], 30));
    const reached = pts(jigsawPath(100, [0, 1, 0, 0], 30, [0, 2, 0, 0]));
    // Every x on the right side moves out by 2; every y stays.
    expect(reached.length).toBe(plain.length);
    for (let k = 0; k < plain.length; k += 2) {
      if (plain[k] >= 130) expect(reached[k]).toBeCloseTo(plain[k] + 2);
      expect(reached[k + 1]).toBeCloseTo(plain[k + 1]);
    }
  });

  it("fitSize: a jigsaw piece shrinks so its knobs fit the slot; other looks fill it (T-0809)", () => {
    const puzzle = lookFor("puzzle");
    const s = fitSize(puzzle, 92);
    expect(s * (1 + 2 * JIGSAW_DEPTH)).toBeLessThanOrEqual(92);
    expect(fitSize(lookFor("toy-bricks"), 92)).toBe(92);
    expect(fitSize(lookFor("classic"), 34)).toBe(34);
  });

  it("seam: a joined line is never wider than the border (T-0811)", () => {
    for (const look of LOOKS) if (look.seam != null) expect(look.seam, look.id).toBeLessThanOrEqual(look.border);
    expect(lookFor("stained-glass").seam).toBe(1);
  });

  it("studHeight: bricks only, never under 3pt (T-0809)", () => {
    expect(studHeight(lookFor("toy-bricks"), 92)).toBe(8);
    expect(studHeight(lookFor("toy-bricks"), 20)).toBe(3);
    expect(studHeight(lookFor("classic"), 92)).toBe(0);
  });

  it("jigsawEdges: a flat side mask straightens those sides only (T-0808)", () => {
    expect(jigsawEdges(0, SIDE_N | SIDE_W)).toEqual([0, 1, -1, 0]);
    expect(jigsawEdges(1, SIDE_E | SIDE_S)).toEqual([1, 0, 0, -1]);
    expect(jigsawEdges(1, 0)).toEqual(jigsawEdges(1));
  });

  it("neighbourMask: the sides with a tile next to them, never across the board's edge (T-0808)", () => {
    // 3x3: tiles at 1, 3, 4, 5, 7 (a plus) and 2 (top right).
    const b = [null, "a", "b", "c", "d", "e", null, "f", null];
    expect(neighbourMask(b, 3, 4)).toBe(SIDE_N | SIDE_E | SIDE_S | SIDE_W);
    expect(neighbourMask(b, 3, 2)).toBe(SIDE_W | SIDE_S);
    // 3 is the left of row 1: 2 (end of row 0) is not its left neighbour.
    expect(neighbourMask(b, 3, 3)).toBe(SIDE_E);
    expect(neighbourMask(b, 3, 5)).toBe(SIDE_N | SIDE_W);
    expect(neighbourMask(b, 3, 7)).toBe(SIDE_N);
  });

  it("boardEdges: the sides on the board's edge (T-0808)", () => {
    expect(boardEdges(3, 0)).toBe(SIDE_N | SIDE_W);
    expect(boardEdges(3, 4)).toBe(0);
    expect(boardEdges(3, 8)).toBe(SIDE_E | SIDE_S);
    expect(boardEdges(3, 5)).toBe(SIDE_E);
  });

  it("boardJoins: each touching pair once, corners where four meet, skipping a moved tile (T-0808)", () => {
    const b = ["a", "b", null, "c", "d", null, null, null, "e"];
    const j = boardJoins(b, 3);
    expect(j.pairs).toEqual([
      { a: 0, b: 1, dir: "h" },
      { a: 0, b: 3, dir: "v" },
      { a: 1, b: 4, dir: "v" },
      { a: 3, b: 4, dir: "h" },
    ]);
    expect(j.corners).toEqual([0]);
    const moved = boardJoins(b, 3, [4]);
    expect(moved.pairs).toEqual([{ a: 0, b: 1, dir: "h" }, { a: 0, b: 3, dir: "v" }]);
    expect(moved.corners).toEqual([]);
    // Row ends don't wrap: 2 and 3 are not a pair.
    expect(boardJoins(["", "", "x", "y"].map((x) => x || null), 2).pairs).toEqual([{ a: 2, b: 3, dir: "h" }]);
  });

  it("jigsawEdges: neighbouring squares always interlock", () => {
    const [a, b] = [jigsawEdges(0), jigsawEdges(1)];
    // a's right meets b's left; a's bottom meets b's top (and the other way round).
    expect(a[1]).toBe(-b[3]);
    expect(a[3]).toBe(-b[1]);
    expect(a[2]).toBe(-b[0]);
    expect(a[0]).toBe(-b[2]);
    expect(jigsawEdges(2)).toEqual(a);
  });

  it("jigsawPath: closed, fixed, knobs reach the margin and sockets stay inside", () => {
    const size = 60;
    const m = size * JIGSAW_DEPTH;
    const d = jigsawPath(size, [1, -1, 0, 1], m);
    expect(d.startsWith(`M ${m} ${m}`)).toBe(true);
    expect(d.endsWith("Z")).toBe(true);
    expect(jigsawPath(size, [1, -1, 0, 1], m)).toBe(d);
    expect(jigsawPath(0, [1, 1, 1, 1], 0)).toBe("");
    const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const xs = nums.filter((_, i) => i % 2 === 0);
    const ys = nums.filter((_, i) => i % 2 === 1);
    // The top knob reaches up to the margin's edge, the left knob to its left edge; nothing passes them.
    expect(Math.min(...ys)).toBeCloseTo(0, 0);
    expect(Math.min(...xs)).toBeCloseTo(0, 0);
    // The right edge is a socket and the bottom flat: nothing passes the box there.
    expect(Math.max(...xs)).toBeLessThanOrEqual(m + size);
    expect(Math.max(...ys)).toBeLessThanOrEqual(m + size);
  });

  it("lists every id once, Classic first", () => {
    expect(LOOKS.map((l) => l.id)).toEqual([...LOOK_IDS]);
    expect(LOOKS[0].id).toBe("classic");
  });

  it("Classic is today's tiles exactly", () => {
    const c = lookFor("classic");
    expect(c.fill).toEqual({ F: "#C9B8F5", N: "#B5DDA4", M: "#F5C96B", C: "#9ED9D5", P: "#F4A38C", S: "#A9B8E8" });
    expect([c.ink, c.border, c.radius, c.shadow]).toEqual(["#111417", 1.5, 3, 2]);
  });

  it("an unknown or missing id falls back to Classic", () => {
    expect(lookFor("plaid").id).toBe("classic");
    expect(lookFor(undefined).id).toBe("classic");
  });

  for (const look of LOOKS) {
    it(`${look.name}: names are readable on every tier (contrast >= 4.5)`, () => {
      for (const t of LOOK_TIERS) {
        const s = tierStyle(look, t);
        for (const ground of [s.fill, ...(look.gradient?.[t] ?? []), ...(look.pattern === "mosaic" ? mosaicShades(s.fill) : [])])
          expect(contrast(s.ink, ground), `${look.id} ${t} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`${look.name}: the six tiers stay apart (CIE76 >= 12)`, () => {
      for (const a of LOOK_TIERS)
        for (const b of LOOK_TIERS)
          if (a < b)
            expect(distance(tierStyle(look, a).signature, tierStyle(look, b).signature), `${look.id} ${a}/${b}`).toBeGreaterThanOrEqual(12);
    });

    if (look.mark)
      it(`${look.name}: the tier mark shows against the tile (contrast >= 1.6)`, () => {
        for (const t of LOOK_TIERS) expect(contrast(look.mark!.color[t], look.fill[t]), `${look.id} ${t}`).toBeGreaterThanOrEqual(1.6);
      });
  }
});
