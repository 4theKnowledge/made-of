import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LINK_PAUSED } from "@/graph/link-live";
import { AppOnlyGame } from "@/components/common/AppOnlyGame";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Link · Made Of",
  description:
    "A daily puzzle, or free play: link a start thing to a goal thing by following what each is made of.",
  alternates: { canonical: "/link" },
};

// The web no longer plays Link (T-0622): the app does. While Link is
// paused (LINK_PAUSED in src/graph/link-live.ts) the route still 404s.
export default function LinkPage() {
  if (LINK_PAUSED) notFound();
  return <AppOnlyGame game="Link" current="link" />;
}
