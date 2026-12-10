/**
 * The web's share sheet. The share text and links themselves are built in
 * `@made-of/core/combine/share`; this is the browser half (Web Share API,
 * clipboard fallback), so it stays out of the shared core.
 */

import type { SharePayload } from "@made-of/core/combine/share";

/** Fire the native share sheet if available, else write to clipboard.
 *  Accepts a {title, text, url} payload so the OS share sheet can render
 *  a rich preview; falls back to a flat "text\nurl" string on clipboard. */
export async function shareText(
  payload: SharePayload | string,
): Promise<"shared" | "copied" | "failed"> {
  if (typeof navigator === "undefined") return "failed";
  const p: SharePayload =
    typeof payload === "string"
      ? { title: "Made Of", text: payload, url: "" }
      : payload;
  const nav = navigator as Navigator & {
    share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
    canShare?: (data: { title?: string; text?: string; url?: string }) => boolean;
  };
  if (nav.share) {
    // When a URL is present, share URL-only so iMessage (and most OS share
    // sheets) render a Rich Link preview from our OG card. Including `text`
    // alongside `url` drops iMessage into the compact bubble with no image.
    const data = p.url
      ? { title: p.title, url: p.url }
      : { title: p.title, text: p.text };
    if (!nav.canShare || nav.canShare(data)) {
      try {
        await nav.share(data);
        return "shared";
      } catch {
        // User cancelled or share failed; try clipboard as fallback.
      }
    }
  }
  const flat = p.url ? `${p.text}\n${p.url}` : p.text;
  try {
    await navigator.clipboard.writeText(flat);
    return "copied";
  } catch {
    return "failed";
  }
}
