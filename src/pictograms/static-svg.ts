/**
 * Pictograms are inner SVG markup styled by class (`.b`, `.l`, `.k`, `.w`;
 * see `.ic svg .x` in globals.css and the allowlist in sanitise.ts). Image
 * renderers (next/og, email) have no stylesheet, so this bakes each class
 * into presentation attributes and wraps the markup in a standalone <svg>.
 */

const INK = "#111417";

const CLASS_ATTRS: Record<string, string> = {
  b: `fill="#fff" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"`,
  l: `fill="none" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"`,
  k: `fill="${INK}"`,
  w: `fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"`,
};

/** Replace `class="b"` etc. with the equivalent attributes. Unknown
 *  classes are dropped (the sanitiser never lets them in anyway). */
export function inlinePictogramClasses(inner: string): string {
  return inner.replace(/\sclass="([^"]*)"/g, (_m, cls: string) => {
    const attrs = cls
      .split(/\s+/)
      .map((c) => CLASS_ATTRS[c])
      .filter(Boolean);
    return attrs.length ? ` ${attrs[attrs.length - 1]}` : "";
  });
}

/** Standalone 32×32 SVG document for a pictogram. */
export function pictogramSvg(inner: string, size = 32): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${size}" height="${size}">${inlinePictogramClasses(inner)}</svg>`;
}

/** `data:` URI for a pictogram, for <img src> in next/og. */
export function pictogramDataUri(inner: string, size = 32): string {
  return `data:image/svg+xml;base64,${Buffer.from(pictogramSvg(inner, size)).toString("base64")}`;
}
