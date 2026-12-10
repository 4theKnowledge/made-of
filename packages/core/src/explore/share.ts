/**
 * The item Share button's payload (the app's item page header, T-0590):
 * the public `/i/<slug>` page, whose link preview is the item's OG image.
 * One pure function so the app, `/admin/share` and tests read the same
 * text (ways of working: share text lives in a pure function).
 */
import { SHARE_ORIGIN } from "../combine/share-card";

export const ITEM_SHARE_PATH = "/i";

export interface ItemSharePayload {
  /** The message, without the URL. Join them where the platform takes one string. */
  text: string;
  url: string;
  /** The share sheet's subject line (email, some Android targets). */
  title: string;
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** `origin` defaults to the public site; the app passes its own (EXPO_PUBLIC_SITE_URL). */
export function itemSharePayload(item: { name: string; slug: string }, origin: string = SHARE_ORIGIN): ItemSharePayload {
  return {
    text: `What is ${item.name} made of?`,
    url: `${origin.replace(/\/$/, "")}${ITEM_SHARE_PATH}/${encodeURIComponent(item.slug)}`,
    title: `${cap(item.name)} · Made Of`,
  };
}
