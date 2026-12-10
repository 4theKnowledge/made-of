import type { Metadata } from "next";
import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
// Horizontal auto-scrolling variant. To revert to the vertical per-stage
// animation, swap this import to "@/components/home/HeroChain.vertical".
import {
  HeroChain,
  type ChainStage,
  type TreeItem,
} from "@/components/home/HeroChain.horizontal";
import { ModeGrid } from "@/components/home/ModeGrid";
import {
  CombineVisual,
  ExploreVisual,
} from "@/components/home/ModeVisual";
import { getLiveSnapshot } from "@/graph/live";
import { LINK_PAUSED } from "@/graph/link-live";
import { dailyPuzzleFor } from "@/graph/link-puzzle";
import { openDays } from "@made-of/core/combine/daily-window";
import { utcDayKey } from "@made-of/core/combine/daily-window";
import {
  LinkTodayLine,
  LinkTodayVisual,
  type LinkTodayDays,
} from "@/components/home/LinkToday";
import { toMini } from "@/components/home/ModeVisual";

export const dynamic = "force-dynamic";
export const revalidate = 300;

export const metadata: Metadata = {
  title: "Made Of — what anything is made of",
  description:
    "Made Of turns learning how the world is built into a game. Trace anything, from the big bang to the internet.",
  alternates: { canonical: "/" },
};

/**
 * The epic chain: big bang → smartphone, as a six-stage sequence. Each stage
 * converges a handful of real inputs into one final item; stages 3–6 carry
 * the previous stage's final as their first input so the whole thing reads
 * as one pipeline from the first atoms to a modern phone.
 *
 * Every edge below is a verified `f` (made-from) relation in the seed data —
 * if any slug drifts the stage is dropped and we fall back gracefully.
 */
const CHAIN_DEFS: ReadonlyArray<{
  id: string;
  era?: string;
  finalSlug: string;
  inputSlugs: string[];
}> = [
  {
    id: "first-atoms",
    era: "13.8 bya · the first atoms",
    finalSlug: "star",
    inputSlugs: ["hydrogen", "helium"],
  },
  {
    id: "stardust",
    era: "stars forge the elements",
    finalSlug: "rock",
    inputSlugs: ["silicon", "oxygen", "iron"],
  },
  {
    id: "earth",
    era: "a cooling planet",
    finalSlug: "sand",
    inputSlugs: ["rock", "quartz", "water"],
  },
  {
    id: "glassmaking",
    era: "~3500 bce · the first glass",
    finalSlug: "glass",
    inputSlugs: ["sand", "soda-ash", "limestone"],
  },
  {
    id: "screen",
    era: "the modern display",
    finalSlug: "screen",
    inputSlugs: ["glass", "plastic", "copper-wire"],
  },
  {
    id: "phone",
    era: "and finally…",
    finalSlug: "smartphone",
    inputSlugs: ["screen", "microchip", "battery"],
  },
];

export default async function HomePage() {
  const live = await getLiveSnapshot();

  const toTreeItem = (slug: string): TreeItem | null => {
    const node = live.snapshot.bySlug.get(slug);
    if (!node) return null;
    return {
      slug: node.slug,
      name: node.name,
      tier: node.tier,
      kind: node.kind,
      symbol: node.symbol,
      pictogram: node.pictogram,
    };
  };

  const stages: ChainStage[] = [];
  for (const def of CHAIN_DEFS) {
    const final = toTreeItem(def.finalSlug);
    if (!final) continue;
    const inputs: TreeItem[] = [];
    let complete = true;
    for (const slug of def.inputSlugs) {
      const t = toTreeItem(slug);
      if (!t) {
        complete = false;
        break;
      }
      inputs.push(t);
    }
    if (complete) {
      stages.push({
        id: def.id,
        era: def.era,
        inputs,
        final,
      });
    }
  }

  const linkDays = LINK_PAUSED ? null : await linkTodayDays(live);
  const linkFallback = utcDayKey();

  return (
    <main className="wrap">
      <Header current="home" />

      <section className="homeHero">
        <h1>
          Everything is <span className="homeHero-mark">made of</span>{" "}
          something.
        </h1>
        <p>
          Made Of turns learning how the world is built into a game. Trace
          anything, from the big bang to the internet.
        </p>

        {stages.length > 0 && <HeroChain stages={stages} />}
      </section>

      <ModeGrid
        combineVisual={
          <CombineVisual
            items={{
              rock: live.snapshot.bySlug.get("rock"),
              water: live.snapshot.bySlug.get("water"),
              clay: live.snapshot.bySlug.get("clay"),
            }}
          />
        }
        exploreVisual={
          <ExploreVisual
            items={{
              flour: live.snapshot.bySlug.get("flour"),
              water: live.snapshot.bySlug.get("water"),
              bread: live.snapshot.bySlug.get("bread"),
              sandwich: live.snapshot.bySlug.get("sandwich"),
            }}
          />
        }
        link={
          linkDays
            ? {
                visual: <LinkTodayVisual days={linkDays} fallback={linkFallback} />,
                detail: <LinkTodayLine days={linkDays} fallback={linkFallback} />,
              }
            : undefined
        }
      />

      <Footer />
    </main>
  );
}

/**
 * Start, goal, number and par for every Link daily that is "today"
 * somewhere (T-0470); the browser picks its own. Never the path. A failure
 * here drops the puzzle line, not the card or the page.
 */
async function linkTodayDays(
  live: Awaited<ReturnType<typeof getLiveSnapshot>>,
): Promise<LinkTodayDays> {
  const out: LinkTodayDays = {};
  for (const day of openDays()) {
    try {
      const p = await dailyPuzzleFor(live, day);
      const start = toMini(live.snapshot.nodes.get(p.startId));
      const goal = toMini(live.snapshot.nodes.get(p.goalId));
      if (start && goal) out[day] = { number: p.n, par: p.par, start, goal };
    } catch (err) {
      console.error("[home] link daily", day, err);
    }
  }
  return out;
}
