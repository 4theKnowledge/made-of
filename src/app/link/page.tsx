import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Footer } from "@/components/common/Footer";
import { Header } from "@/components/common/Header";
import { getLiveSnapshot } from "@/graph/live";
import { dailyPuzzleFor } from "@/graph/link-puzzle";
import { LINK_PAUSED } from "@/graph/link-live";
import { getExploreView } from "@/graph/explore";
import { openDays } from "@made-of/core/combine/daily-window";
import { LinkDaily, type LinkDayPayload } from "@/components/link/LinkDaily";
import { FreePlayShell } from "@/components/link/FreePlayShell";

type LinkMode = "daily" | "free";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Link · Made Of",
  description:
    "A daily puzzle, or free play: link a start thing to a goal thing by following what each is made of.",
  alternates: { canonical: "/link" },
};

// Link mode is paused — route 404s publicly while the code stays intact.
// See LINK_PAUSED in src/graph/link-live.ts to bring it back.
const PAUSED = LINK_PAUSED;

export default async function LinkPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string }>;
}) {
  if (PAUSED) notFound();
  const { mode: modeParam } = await searchParams;
  const mode: LinkMode = modeParam === "free" ? "free" : "daily";

  if (mode === "free") {
    return (
      <main className="wrap">
        <Header current="link" />
        <FreePlayShell />
        <Footer />
      </main>
    );
  }

  // Local-midnight dailies (T-0470): every day that is "today" somewhere
  // right now goes to the browser, which picks its own local day, the same
  // way Combine does. Start and goal are public; the path is not.
  const live = await getLiveSnapshot();
  const dailies: Record<string, LinkDayPayload> = {};
  for (const day of openDays()) {
    const p = await dailyPuzzleFor(live, day);
    const start = live.snapshot.nodes.get(p.startId);
    const goal = live.snapshot.nodes.get(p.goalId);
    if (!start || !goal) continue;
    const initialView = await getExploreView(start.slug, { includeCanary: true });
    if (!initialView) continue;
    const item = (n: typeof start) => ({
      code: live.itemCodes.toCode(n.slug)!,
      name: n.name,
      tier: n.tier,
      kind: n.kind,
      symbol: n.symbol,
    });
    dailies[day] = {
      puzzle: {
        date: day,
        number: p.n,
        par: p.par,
        ref: { kind: "daily", date: day },
        start: item(start),
        goal: item(goal),
      },
      initialView,
      exploreHref: `/explore/${start.slug}`,
    };
  }

  return (
    <main className="wrap">
      <Header current="link" />
      <LinkDaily dailies={dailies} />
      <Footer compactOnMobile />
    </main>
  );
}
