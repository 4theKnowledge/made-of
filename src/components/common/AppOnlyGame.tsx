import Link from "next/link";
import { Footer } from "@/components/common/Footer";
import { Header } from "@/components/common/Header";
import { ButtonGroup } from "@/components/common/ButtonGroup";

/** Placeholder for a game that is played in the app only (T-0622). The web
 *  stopped running Combine and the Daily link on 11 Dec 2026: a browser
 *  game kept playing runs the server had ended, and lost them. The app
 *  plays on the server, so scores and collections are always saved. */
export function AppOnlyGame({ game, current }: { game: string; current: "combine" | "link" }) {
  const appStoreUrl = process.env.APP_STORE_URL;
  return (
    <main className="wrap">
      <Header current={current} />
      <section className="phero">
        <span className="eyebrow">{game}</span>
        <h2>{game} now lives in the Made Of app.</h2>
        <p>
          We&rsquo;ve moved the games to Made Of for iPhone, so every run, score and discovery is saved in one
          place. Sign in there with the same email and everything you&rsquo;ve played is waiting for you.
        </p>
      </section>
      <section className="feat">
        <ButtonGroup size="tight" align="start">
          {appStoreUrl ? (
            <a href={appStoreUrl} className="btn primary">
              Get the app
            </a>
          ) : null}
          <Link href="/leaderboard" className={appStoreUrl ? "btn" : "btn primary"}>
            Leaderboard
          </Link>
          <Link href="/explore/water" className="btn">
            Explore
          </Link>
        </ButtonGroup>
      </section>
      <Footer />
    </main>
  );
}
