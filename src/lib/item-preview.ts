import type { Metadata } from "next";

/**
 * The stealth-mode item preview stub (T-0592). In the private beta a
 * signed-out visitor (or a chat app's link-preview bot) opening a shared
 * /i/<slug> link gets this instead of the item page: enough for the link to
 * unfurl as the item's card, and a way in. Built only from the item's name
 * and slug, so it can never carry links, recipes or evidence.
 */
export interface PreviewItem {
  slug: string;
  name: string;
}

/** The item's preview image, served by src/app/i/[slug]/opengraph-image.tsx. */
export function itemPreviewImage(slug: string) {
  return {
    url: `/i/${encodeURIComponent(slug)}/opengraph-image`,
    width: 1200,
    height: 630,
  };
}

/** Title, a one-line description and the image. Never indexed. */
export function itemPreviewMetadata(item: PreviewItem): Metadata {
  const title = `${item.name} · Made Of`;
  const description = `What ${item.name} is made of, traced back to the big bang.`;
  const image = { ...itemPreviewImage(item.slug), alt: `${item.name} on Made Of` };
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: {
      title,
      description,
      type: "article",
      url: `/i/${encodeURIComponent(item.slug)}`,
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image.url],
    },
  };
}

/** What the stub's body says, and where its button goes: sign-in, coming
 *  back to the item afterwards (sign-in checks `next` with safeNext). */
export function itemPreviewBody(item: PreviewItem): { heading: string; signInHref: string } {
  return {
    heading: `Sign in to see what ${item.name} is made of`,
    signInHref: `/sign-in?${new URLSearchParams({ next: `/i/${item.slug}` })}`,
  };
}
