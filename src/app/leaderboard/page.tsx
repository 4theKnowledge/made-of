import type { Metadata } from "next";
import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { getSession } from "@/lib/session";
import { getDailyPayload } from "@/combine/daily-schedule-db";
import { utcDayKey } from "@made-of/core/combine/daily-window";
import { latestOpenDay } from "@made-of/core/combine/daily-window";
import { prevDay } from "@/combine/daily-schedule";
import { DailyLeaderboard } from "./DailyLeaderboard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Leaderboard · Made Of",
  description:
    "Top players on today's daily puzzles, Combine and Link. See who finished fastest and how you compare.",
  alternates: { canonical: "/leaderboard" },
  openGraph: {
    title: "Leaderboard · Made Of",
    description:
      "Top players on today's daily puzzles, Combine and Link. See who finished fastest and how you compare.",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "Leaderboard · Made Of",
    description:
      "Top players on today's daily puzzles, Combine and Link. See who finished fastest and how you compare.",
  },
};

export default async function LeaderboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // ?game=link opens the Link tab, e.g. from Link's result sheet (T-0473).
  const initialGame = (await searchParams).game === "link" ? "link" : "combine";
  // Local-midnight dailies (T-0436): the viewer's today may be a day ahead
  // of the server's UTC date. Load 8 days from the newest open one; the
  // client shows 7 ending at the viewer's local date.
  const today = utcDayKey();
  const theme = "everything" as const;

  // Pre-resolve the manifest size for the 7 visible days so the UI can
  // render `X / N` without a second round-trip per day. Days without a
  // payload resolve to null (hide the divisor).
  const days: string[] = [];
  let cursor = latestOpenDay();
  for (let i = 0; i < 8; i++) {
    days.push(cursor);
    cursor = prevDay(cursor);
  }
  const payloadEntries = await Promise.all(
    days.map(async (d) => {
      try {
        const payload = await getDailyPayload(theme, d);
        const size = payload?.manifest?.length ?? 0;
        return [d, size > 0 ? size : null] as const;
      } catch {
        return [d, null] as const;
      }
    }),
  );
  const manifestSizeByDay: Record<string, number | null> = Object.fromEntries(payloadEntries);

  const session = await getSession();
  const currentUserHandle =
    (session?.user as { handle?: string | null } | undefined)?.handle ?? null;

  return (
    <main className="wrap">
      <Header current="leaderboard" />
      <div className="pricing">
        <section className="phero">
          <span className="eyebrow">Leaderboard</span>
          <h2>Who&apos;s on top.</h2>
          <p>
            Today&apos;s best players in the daily puzzles. Combine: fewest turns to find the
            list. Link: fewest moves from start to goal.
          </p>
        </section>
        <DailyLeaderboard
          theme={theme}
          today={today}
          days={days}
          targetByDay={manifestSizeByDay}
          currentUserHandle={currentUserHandle}
          followLocalDay
          initialGame={initialGame}
        />
      </div>
      <Footer compactOnMobile />
    </main>
  );
}
