import type { Metadata } from "next";
import { AppOnlyGame } from "@/components/common/AppOnlyGame";

export const dynamic = "force-dynamic";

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

// The web no longer plays Combine (T-0622): the app does.
export default function CombinePage() {
  return <AppOnlyGame game="Combine" current="combine" />;
}
