import type { Metadata } from "next";
import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { getSession } from "@/lib/session";
import { loadLeaderboardView } from "@/lib/stats/leaderboard-view";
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
  const session = await getSession();
  const currentUserHandle =
    (session?.user as { handle?: string | null } | undefined)?.handle ?? null;
  // The same loader as GET /api/leaderboard (T-0578). Local-midnight
  // dailies (T-0436): the viewer's today may be a day ahead of the
  // server's UTC date, so it's 8 days from the newest open one (the
  // client shows 7 ending at the viewer's local date)
  // and each day's Combine list size, so the UI can render `X / N` without
  // a round trip per day. Days without a list are null (no divisor).
  const view = await loadLeaderboardView(currentUserHandle);
  const { theme, today } = view;
  const days = view.days.map((d) => d.day);
  const manifestSizeByDay: Record<string, number | null> = Object.fromEntries(
    view.days.map((d) => [d.day, d.combineTarget]),
  );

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
