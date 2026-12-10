import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Footer } from "@/components/common/Footer";
import { Header } from "@/components/common/Header";
import { getItemPage } from "@/graph/queries";
import { itemPreviewBody, itemPreviewMetadata } from "@/lib/item-preview";
import { stealthSignInTarget } from "@/lib/request-rules";

/**
 * Stealth-mode preview stub for a shared item link (T-0592). Not linked
 * anywhere: src/middleware.ts rewrites a signed-out GET of /i/<slug> here
 * while STEALTH_MODE=1, so the shared URL unfurls as the item's card and
 * still leads to sign-in. Carries the title and preview image only.
 *
 * Dynamic, so the response is never cached and shared with the signed-in
 * page at the same URL.
 */
export const dynamic = "force-dynamic";

interface Params {
  slug: string;
}

/** The live, non-canary item, or null. getItemPage reads the live snapshot
 *  (status = live only) and drops canaries. */
async function previewItem(slug: string) {
  const item = await getItemPage(slug);
  return item ? { slug: item.slug, name: item.name } : null;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<Params>;
}): Promise<Metadata> {
  const { slug } = await params;
  const item = await previewItem(slug);
  if (!item) return { robots: { index: false, follow: false } };
  return itemPreviewMetadata(item);
}

export default async function ItemPreviewPage({
  params,
}: {
  params: Promise<Params>;
}) {
  const { slug } = await params;
  const item = await previewItem(slug);
  // Drafts, canaries and unknown slugs get what every gated path gets: the
  // sign-in redirect, so the stub says nothing about whether they exist.
  if (!item) redirect(stealthSignInTarget(`/i/${slug}`, ""));
  const { heading, signInHref } = itemPreviewBody(item);

  return (
    <main className="wrap">
      <Header />
      <div className="pricing">
        <section className="phero">
          <span className="eyebrow">Private beta</span>
          <h2>{heading}</h2>
          <p>
            <Link href={signInHref} className="btn primary" style={{ textDecoration: "none" }}>
              Sign in
            </Link>
          </p>
        </section>
      </div>
      <Footer />
    </main>
  );
}
