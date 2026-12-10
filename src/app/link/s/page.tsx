import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { getSession } from "@/lib/session";
import {
  type LinkShareCard,
  linkShareDescription,
  linkShareHeadline,
  linkShareQuery,
  linkShareRoute,
  linkShareStats,
  linkShareTitle,
  parseLinkShareCard,
} from "@made-of/core/link/share-card";

/**
 * Public landing page for a shared Link result (T-0474), the Link twin of
 * /combine/s. Open to everyone, even in the private beta, so link previews
 * work and a friend who isn't signed in sees the result. Everything comes
 * from the query string; nothing here reads the DB.
 */

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;

function toParams(sp: SP): URLSearchParams {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const one = Array.isArray(v) ? v[0] : v;
    if (one != null) out.set(k, one);
  }
  return out;
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<SP>;
}): Promise<Metadata> {
  const card = parseLinkShareCard(toParams(await searchParams));
  const robots = { index: false, follow: false };
  if (!card) return { title: "Link · Made Of", robots };
  const title = linkShareTitle(card);
  const description = linkShareDescription(card);
  // Re-serialise so the image URL only carries clamped, known keys.
  const image = `/link/og?${linkShareQuery(card)}`;
  return {
    title: `${title} · Made Of`,
    description,
    robots,
    openGraph: {
      title,
      description,
      type: "website",
      siteName: "Made Of",
      images: [{ url: image, width: 1200, height: 630, alt: `${title}: ${linkShareHeadline(card)}` }],
    },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default async function LinkSharePage({ searchParams }: { searchParams: Promise<SP> }) {
  const card = parseLinkShareCard(toParams(await searchParams));
  const session = await getSession();
  const gated = process.env.STEALTH_MODE === "1" && !session?.user?.id;
  const play = card?.day
    ? { href: "/link", label: "Play today’s Link" }
    : { href: "/link?mode=free", label: "Play Link" };
  const cta = gated
    ? { href: `/sign-in?next=${encodeURIComponent(play.href)}`, label: "Sign in to play" }
    : play;

  return (
    <main className="wrap">
      <Header current="link" />
      <div className="pricing cbshare">
        {card ? (
          <>
            <section className="phero">
              <span className="eyebrow">
                {card.day ? `Shared result · ${card.day}` : "Shared result"}
              </span>
              <h2>{linkShareTitle(card)}</h2>
            </section>
            <LinkShareCardView card={card} />
          </>
        ) : (
          <section className="phero">
            <span className="eyebrow">Link</span>
            <h2>That result link is incomplete.</h2>
            <p>It may have been cut off when it was copied.</p>
          </section>
        )}
        <section className="cbshare-cta">
          <p>
            {card?.day
              ? "Everyone gets the same start and goal each day. Get there in fewer moves."
              : "Link two things by following what each is made of, one step at a time."}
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
            {!gated && card?.day ? (
              <Link className="btn" href="/leaderboard?game=link">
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

function LinkShareCardView({ card }: { card: LinkShareCard }) {
  const n = (d: string) => card.squares.filter((x) => x === d).length;
  return (
    <section className="cbshare-card" aria-label="Shared result">
      <div className="lkshare-route">{linkShareRoute(card)}</div>
      {card.squares.length ? (
        <div
          className="cbshare-squares lkshare-squares"
          role="img"
          aria-label={`${n("closer")} moves closer, ${n("same")} level, ${n("further")} further away`}
        >
          {card.squares.map((d, k) => (
            <span key={k} className={d === "closer" ? "g" : d === "same" ? "y" : "r"} />
          ))}
        </div>
      ) : null}
      <div className="cbshare-headline">{linkShareHeadline(card)}</div>
      <ul className="cbshare-stats">
        {linkShareStats(card).map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
    </section>
  );
}
