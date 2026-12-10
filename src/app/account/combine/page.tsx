import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { getSession } from "@/lib/session";
import { loadRunHistoryView, type RunHistoryView } from "@/lib/stats/account-views";
import { RunHistoryList } from "./RunHistoryList";
import { DailyLeaderboardCard } from "./DailyLeaderboardCard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Combine · Account · Made Of",
  description: "Your Combine history and personal bests.",
  alternates: { canonical: "/account/combine" },
  robots: { index: false },
};

export default async function AccountCombinePage() {
  const session = await getSession();
  if (!session) redirect("/sign-in");
  const user = session.user as typeof session.user & { handle?: string | null };

  // The same view the app reads from GET /api/account/combine (T-0560):
  // bests, the latest daily's board, the theme chips and the runs.
  const { bests, leaderboard, themes, runs } = await loadRunHistoryView(
    session.user.id,
  );

  const nothingYet = runs.length === 0;

  return (
    <main className="wrap">
      <Header />
      <div className="pricing">
        <section className="phero">
          <span className="eyebrow">
            <Link href="/account" style={{ color: "inherit" }}>
              Account
            </Link>{" "}
            · Combine
          </span>
          <h2>Your Combine history</h2>
          <p>
            Your 50 most recent Combine runs, your personal bests per theme,
            and the current daily leaderboard.
          </p>
        </section>

        {nothingYet ? (
          <section className="feat">
            <p style={{ margin: 0, color: "var(--muted)" }}>
              No Combine runs yet. Play <Link href="/combine">Combine</Link>{" "}
              and finished games will land here.
            </p>
          </section>
        ) : (
          <>
            <BestsCard bests={bests} />

            {leaderboard && (
              <DailyLeaderboardCard
                day={leaderboard.day}
                theme={leaderboard.theme}
                themeLabel={leaderboard.themeLabel}
                myHandle={user.handle ?? null}
              />
            )}

            <section className="feat">
              <h3 style={{ marginTop: 0 }}>Recent runs</h3>
              <p className="small" style={{ margin: 0, marginBottom: 8 }}>
                Up to 50 most recent finished runs.
              </p>
              <RunHistoryList runs={runs} themeCodes={themes} />
            </section>
          </>
        )}
      </div>
      <Footer />
    </main>
  );
}

function BestsCard({ bests }: { bests: RunHistoryView["bests"] }) {
  return (
    <section className="feat">
      <h3 style={{ marginTop: 0 }}>Personal bests</h3>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
          gap: 16,
        }}
      >
        <Stat
          label="Best score"
          value={bests.bestScoreEver.toLocaleString()}
          hint={
            bests.totalRuns > 0
              ? `across ${bests.totalRuns} runs`
              : "no runs yet"
          }
        />
        <Stat label="Total score" value={bests.totalScoreEver.toLocaleString()} />
        {bests.byTheme.map(({ theme, ...best }) => (
          <Stat
            key={theme}
            label={`Best — ${titleCase(theme)}`}
            value={best.bestScore.toLocaleString()}
          />
        ))}
        {bests.byFastTheme.map(({ theme, ...best }) => (
          <Stat
            key={`fast-${theme}`}
            label={`Best — ${titleCase(theme)} · Fast`}
            value={best.bestScore.toLocaleString()}
            hint={`${best.totalRuns} fast run${best.totalRuns === 1 ? "" : "s"}`}
          />
        ))}
      </div>
    </section>
  );
}

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div>
      <div
        style={{
          fontSize: 11,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color: "var(--muted)",
        }}
      >
        {label}
      </div>
      <div
        style={{
          fontFamily: "var(--mono, 'Chivo Mono'), ui-monospace, monospace",
          fontSize: 22,
          lineHeight: 1.1,
          marginTop: 4,
        }}
      >
        {value}
      </div>
      {hint && (
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
          {hint}
        </div>
      )}
    </div>
  );
}

function titleCase(s: string): string {
  return s.length === 0 ? s : s[0].toUpperCase() + s.slice(1);
}
