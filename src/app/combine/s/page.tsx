import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { getSession } from "@/lib/session";
import { getLiveSnapshot } from "@/graph/live";
import { Pictogram } from "@/pictograms/Pictogram";
import { cap } from "@made-of/core/taxonomy";
import type { GraphNode } from "@/graph/types";
import {
  type ShareCard,
  parseShareCard,
  pickShareParams,
  shareDescription,
  shareHeadline,
  shareQuery,
  shareSquares,
  shareStars,
  shareStats,
  shareTitle,
} from "@made-of/core/combine/share-card";

/**
 * Public landing page for a shared Combine result (T-0448).
 *
 * Open to everyone, even in stealth mode (see STEALTH_PUBLIC_PREFIXES in
 * middleware), so iMessage, WhatsApp and Slack can build a link preview
 * and a friend who isn't signed in sees the score instead of a sign-in
 * wall. Everything shown comes from the query string; nothing here reads
 * the DB, and the board itself stays behind the gate.
 */

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;

function toParams(sp: SP): URLSearchParams {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const one = Array.isArray(v) ? v[0] : v;
    if (one != null) out.set(k, one);
  }
  return pickShareParams(out);
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<SP>;
}): Promise<Metadata> {
  const card = parseShareCard(toParams(await searchParams));
  const robots = { index: false, follow: false };
  if (!card) {
    return { title: "Combine · Made Of", robots };
  }
  const title = shareTitle(card);
  const description = shareDescription(card);
  // Re-serialise rather than echo the raw query, so the image URL only
  // ever carries clamped, known keys.
  const image = `/combine/og?${shareQuery(card)}`;
  return {
    title: `${title} · Made Of`,
    description,
    robots,
    openGraph: {
      title,
      description,
      type: "website",
      siteName: "Made Of",
      images: [{ url: image, width: 1200, height: 630, alt: `${title}: ${shareHeadline(card)}` }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
  };
}

function playTarget(card: ShareCard | null): { href: string; label: string } {
  if (card?.mode === "daily") return { href: "/combine?m=daily", label: "Play today’s Daily" };
  if (card?.mode === "fast") return { href: "/combine?m=fast", label: "Play Fast Combine" };
  return { href: "/combine", label: "Play Combine" };
}

export default async function CombineSharePage({
  searchParams,
}: {
  searchParams: Promise<SP>;
}) {
  const params = toParams(await searchParams);
  const card = parseShareCard(params);
  const session = await getSession();
  const signedIn = !!session?.user?.id;
  const gated = process.env.STEALTH_MODE === "1" && !signedIn;
  const play = playTarget(card);
  // Signed-out beta visitors sign in first, then land where the button
  // promised (the sign-in page honours a same-site `next`).
  const cta = gated
    ? { href: `/sign-in?next=${encodeURIComponent(play.href)}`, label: "Sign in to play" }
    : play;

  return (
    <main className="wrap">
      <Header current="combine" />
      <div className="pricing cbshare">
        {card ? (
          <>
            <section className="phero">
              <span className="eyebrow">Shared result</span>
              <h2>{shareTitle(card)}</h2>
            </section>
            <ShareCardView card={card} best={await bestNode(card.bestSlug)} />
          </>
        ) : (
          <section className="phero">
            <span className="eyebrow">Combine</span>
            <h2>That result link is incomplete.</h2>
            <p>It may have been cut off when it was copied.</p>
          </section>
        )}
        <section className="cbshare-cta">
          <p>
            {card?.mode === "daily"
              ? "Everyone gets the same daily board. Find the list in fewer turns."
              : "Place touching things that make something, and watch recipes chain into one another."}
          </p>
          {gated ? (
            <p className="cbshare-note">
              Made Of is in private beta. Sign in with your invited email to play.
            </p>
          ) : null}
          <div className="cbshare-actions">
            <Link className="btn primary" href={cta.href}>
              {cta.label}
            </Link>
            {!gated && card?.mode === "daily" ? (
              <Link className="btn" href="/leaderboard">
                Leaderboard
              </Link>
            ) : null}
          </div>
        </section>
      </div>
      <Footer />
    </main>
  );
}

/** The best item, when the card names a live one (T-0484). The live
 *  snapshot holds published items only. */
async function bestNode(slug: string): Promise<GraphNode | null> {
  if (!slug) return null;
  try {
    return (await getLiveSnapshot()).snapshot.bySlug.get(slug) ?? null;
  } catch {
    return null;
  }
}

function ShareCardView({ card, best }: { card: ShareCard; best: GraphNode | null }) {
  const squares = shareSquares(card);
  const stats = shareStats(card).filter((t) => !(best && t.startsWith("best: ")));
  const stars = shareStars(card);
  return (
    <section className="cbshare-card" aria-label="Shared result">
      {squares.length ? (
        <div
          className="cbshare-squares"
          role="img"
          aria-label={
            `${card.coreFound} of ${card.coreSize} found` +
            (stars.length ? `, ${card.bonusFound} of ${card.bonusSize} bonus` : "")
          }
        >
          {squares.map((on, k) => (
            <span key={k} className={on ? "on" : undefined} />
          ))}
          {stars.map((on, k) => (
            <svg key={`s${k}`} className={`star${on ? " on" : ""}`} viewBox="1 1 22 22" aria-hidden="true">
              <path d="M12 1.8l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 17.9l-6.4 3.5 1.4-7.1-5.3-5 7.2-.9z" />
            </svg>
          ))}
        </div>
      ) : null}
      <div className="cbshare-headline">{shareHeadline(card)}</div>
      {best ? (
        <div className="cbshare-best">
          <Pictogram name={best.name} tier={best.tier} kind={best.kind} symbol={best.symbol} pictogram={best.pictogram} />
          <div>
            <span>Best make</span>
            <strong>{cap(best.name)}</strong>
          </div>
        </div>
      ) : null}
      <ul className="cbshare-stats">
        {stats.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
    </section>
  );
}
