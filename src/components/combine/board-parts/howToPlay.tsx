import React from "react";
import type { HowToPlayStep } from "@/components/common/HowToPlay";
import { GlyphCrumble } from "./onboarding";

/** How to play, per mode (T-0461). The tutorial teaches the controls, so
 *  this covers the rules of the mode you're in. */
export function combineHowToPlay(
  mode: "endless" | "fast" | "daily",
  missions: boolean,
): { title: React.ReactNode; steps: HowToPlayStep[] } {
  const helpers: HowToPlayStep = {
    glyph: (
      <span className="ml">
        <b />
        <i />
      </span>
    ),
    title: "Helpers get you unstuck",
    body: "Hints, swaps, moves, pulls and more. Each use spends a charge.",
  };
  const crumble: HowToPlayStep = {
    glyph: <GlyphCrumble />,
    title: "Idle tiles crumble",
    body: "A tile nothing can use yet starts a countdown and falls off when it runs out. The fuller the board, the faster it goes. The run ends when the board fills up.",
  };

  if (mode === "daily") {
    return {
      title: <>One puzzle a day, the same for everyone.</>,
      steps: [
        {
          glyph: <GlyphList />,
          title: "Make today's list",
          body: "The list at the top shows what to make. Make everything on it to finish the puzzle.",
        },
        {
          glyph: <GlyphTurns />,
          title: "Fewer turns ranks higher",
          body: "The leaderboard ranks on how many turns you took to finish the list. Every placement, pull and helper counts as a turn.",
        },
        {
          glyph: <GlyphBonus />,
          title: "Bonus items are optional",
          body: "After the list, keep going for the harder bonus row. Bonus items don't cost you anything and only break ties.",
        },
        crumble,
        helpers,
      ],
    };
  }

  if (mode === "fast") {
    return {
      title: <>A quick game that&apos;s all about the score.</>,
      steps: [
        {
          glyph: <GlyphScore />,
          title: "Every combine scores",
          body: "Bigger results score more. Making a finished thing ships it off the board for a bonus.",
        },
        {
          glyph: <GlyphChain />,
          title: "Chain for more",
          body: "When one combine sets off another, the chain multiplies the points.",
        },
        crumble,
        helpers,
      ],
    };
  }

  if (!missions) {
    return {
      title: <>A long run with no finish line.</>,
      steps: [
        {
          glyph: <GlyphScore />,
          title: "Every combine scores",
          body: "Bigger results score more, and shipping a finished thing pays a bonus. Your best score is kept.",
        },
        {
          glyph: <GlyphLevel />,
          title: "Discoveries open chapters",
          body: "Each new thing you make fills the chapter bar. A new chapter brings new tiles and helpers.",
        },
        crumble,
        helpers,
      ],
    };
  }

  return {
    title: <>Finish missions, level up, and don&apos;t run out of lives.</>,
    steps: [
      {
        glyph: <GlyphMissions />,
        title: "Three missions at a time",
        body: "The cards at the top are your missions. Finish one for points and sometimes a helper, and a new one takes its place. Tap a card to see what it needs.",
      },
      {
        glyph: <GlyphLevel />,
        title: "Three missions, one level",
        body: "Every three missions you finish takes you up a level. Each level gives you a bigger hold and more helpers.",
      },
      {
        glyph: <GlyphLives />,
        title: "Watch the turns",
        body: "The number on each card is how many turns you have left. If it hits zero you lose a life and get a new mission. Lose all three lives and the run ends. Levelling up gives a life back.",
      },
      {
        glyph: <GlyphNew />,
        title: "New things pay best",
        body: "Making something you've never made before pays a big bonus. Making the same thing over and over in one run pays less each time.",
      },
      crumble,
      helpers,
    ],
  };
}

/* Glyphs for the mode rules (T-0461), drawn in the same ink-tile style
   as the tutorial glyphs. Styles: `.howto-glyph .hg*` in globals.css. */

const T = ({ t, cls = "" }: { t: string; cls?: string }) => <span className={`mt sm ${t} ${cls}`} />;

/** Three mission cards; the top one fills and a turn badge sits on each. */
function GlyphMissions() {
  return (
    <span className="hgcards" aria-hidden="true">
      {[12, 7, 20].map((n, i) => (
        <span key={i} className={`hgcard${i === 0 ? " fill" : ""}`}>
          <i />
          <b>{n}</b>
        </span>
      ))}
    </span>
  );
}

/** A level badge whose three pips fill, then the number ticks over. */
function GlyphLevel() {
  return (
    <span className="hglevel" aria-hidden="true">
      <b>Lv</b>
      <span className="pips">
        <i />
        <i />
        <i />
      </span>
    </span>
  );
}

/** A turn badge counting down to red, and a life going out. */
function GlyphLives() {
  return (
    <span className="hglives" aria-hidden="true">
      <span className="hgcard">
        <i />
        <b className="urgent">1</b>
      </span>
      <span className="hglife">
        <i className="on" />
        <i className="on" />
        <i className="on out" />
      </span>
    </span>
  );
}

/** A new tile with a big bonus next to a repeat that pays less. */
function GlyphNew() {
  return (
    <span className="hgnew" aria-hidden="true">
      <span className="col">
        <span className="pts big">+60</span>
        <span className="mt md P hgpop" />
        <span className="tag">new</span>
      </span>
      <span className="col dim">
        <span className="pts">+5</span>
        <span className="mt md M" />
        <span className="tag">again</span>
      </span>
    </span>
  );
}

/** Today's list: three tiles ticking off. */
function GlyphList() {
  return (
    <span className="hglist" aria-hidden="true">
      {["M", "P", "C"].map((t, i) => (
        <span key={t} className="row" style={{ animationDelay: `${i * 0.35}s` }}>
          <T t={t} />
          <i />
        </span>
      ))}
    </span>
  );
}

/** Bonus row: dashed tiles with a plus. */
function GlyphBonus() {
  return (
    <span className="hgbonus" aria-hidden="true">
      <span className="d">+</span>
      <span className="d">+</span>
      <span className="d">+</span>
    </span>
  );
}

/** A chain: one combine sets off the next, and the multiplier grows. */
function GlyphChain() {
  return (
    <span className="hgchain" aria-hidden="true">
      <T t="M" />
      <span className="ar">›</span>
      <T t="P" />
      <span className="ar">›</span>
      <T t="C" />
      <span className="x">×2</span>
    </span>
  );
}

/** Turn counter for the daily ranking. */
function GlyphTurns() {
  return (
    <span className="hgturns" aria-hidden="true">
      <b>14</b>
      <span>turns</span>
    </span>
  );
}

/** A score that counts up. */
function GlyphScore() {
  return <span className="msc">+pts</span>;
}
