import Link from "next/link";
import type { ReactNode } from "react";

interface Mode {
  href: string;
  eyebrow: string;
  title: string;
  blurb: string;
  /** Extra line under the blurb (the Link card's puzzle of the day). */
  detail?: ReactNode;
  cta: string;
  primary?: boolean;
  visual?: ReactNode;
}

export function ModeGrid({
  combineVisual,
  exploreVisual,
  link,
}: {
  combineVisual?: ReactNode;
  exploreVisual?: ReactNode;
  /** Present only while Link is live (LINK_PAUSED false). */
  link?: { visual?: ReactNode; detail?: ReactNode };
}) {
  const modes: Mode[] = [
    {
      href: "/combine",
      eyebrow: "Game",
      title: "Combine",
      blurb:
        "Drag touching things together to make a third, and watch recipes chain. Endless, fast and daily modes, with a lifetime collection as you go.",
      cta: "Play today’s Combine",
      primary: true,
      visual: combineVisual,
    },
    ...(link
      ? [
          {
            href: "/link",
            eyebrow: "Daily puzzle",
            title: "Link",
            blurb:
              "Get from one thing to another by following what each is made of. One new puzzle a day, with a par to beat.",
            detail: link.detail,
            cta: "Play today’s Link",
            visual: link.visual,
          },
        ]
      : []),
    {
      href: "/explore/water",
      eyebrow: "Browse",
      title: "Explore",
      blurb:
        "Pick anything and see what it takes and what it leads to. Follow a thread as far as you like.",
      cta: "Start exploring",
      visual: exploreVisual,
    },
  ];

  return (
    <section className={`homeModes${modes.length === 3 ? " homeModes-3" : ""}`}>
      {modes.map((m) => (
        <article
          key={m.href}
          className={`feat modeCard${m.primary ? " modeCard-primary" : ""}`}
        >
          <div className="modeCard-head">
            <div className="modeCard-text">
              <span className="eyebrow">{m.eyebrow}</span>
              <h3>{m.title}</h3>
              <p>{m.blurb}</p>
              {m.detail}
            </div>
            {m.visual && <div className="modeCard-viz">{m.visual}</div>}
          </div>
          <Link
            href={m.href}
            className={`btn${m.primary ? " primary" : ""}`}
            style={{ alignSelf: "flex-start", marginTop: "auto" }}
          >
            {m.cta}
          </Link>
        </article>
      ))}
    </section>
  );
}
