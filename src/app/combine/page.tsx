import type { Metadata } from "next";
import { CombinePageBody } from "@/components/combine/CombinePageBody";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;

function pick(sp: SP, key: string): string | null {
  const v = sp[key];
  if (!v) return null;
  return Array.isArray(v) ? v[0] ?? null : v;
}

// Shared results live on /combine/s (T-0448); middleware redirects old
// share links that still point here, so this page only needs the generic
// card.
const TITLE = "Combine · Made Of";
const DESCRIPTION =
  "A tile-combining puzzle. Place touching things that make something, and watch recipes chain into one another.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/combine" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    type: "website",
    images: ["/combine/og"],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: ["/combine/og"],
  },
};

export default async function CombinePage({
  searchParams,
}: {
  searchParams: Promise<SP>;
}) {
  const sp = await searchParams;
  const theme = pick(sp, "t") ?? undefined;
  const mode = pick(sp, "m") ?? undefined;
  return <CombinePageBody theme={theme} mode={mode} />;
  // CombinePageBody honours "tutorial" and "daily" from ?m= (fast is retired,
  // T-0582); other
  // values fall through to the normal resume logic.
}
