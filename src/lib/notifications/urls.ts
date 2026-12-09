/** Absolute base URL for links and images inside emails. */
export function siteBase(): string {
  const raw =
    process.env.NEXT_PUBLIC_SITE_URL ?? process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
  return raw.replace(/\/$/, "");
}

/** Base for images in emails. EMAIL_ASSET_BASE lets local testing point
 *  at a public tunnel, since mail clients can't fetch localhost. */
export function emailAssetBase(): string {
  const raw = process.env.EMAIL_ASSET_BASE ?? siteBase();
  return raw.replace(/\/$/, "");
}
