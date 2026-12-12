"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useId, useState } from "react";
import { AuthNavLink } from "./AuthNavLink";
import { NavDrawerMenu } from "./NavDrawerMenu";
import { useDailyPending } from "@/components/combine/useDailyPending";
import { useLinkDailyPending } from "@/components/link/useLinkDailyPending";
import { LINK_PAUSED } from "@/graph/link-live";
import { ResponsiveSheet } from "./ResponsiveSheet";
import { ThemeToggle } from "./ThemeToggle";

type Current =
  | "home"
  | "combine"
  | "link"
  | "craft"
  | "explore"
  | "directory"
  | "leaderboard"
  | "pricing"
  | "about"
  | "account";

type NavLink = { href: string; label: string; key: Current };
type NavGroup = { label?: string; links: NavLink[] };

/** Nav grouped by what each item is. The drawer shows the group labels
 *  as headings; the desktop tabs show a divider between groups (T-0416).
 *  Link and Craft stay out of the public nav (T-0107). */
function buildGroups(exploreHref: string): NavGroup[] {
  return [
    { links: [{ href: "/", label: "Home", key: "home" }] },
    {
      label: "Play",
      links: [
        { href: "/combine", label: "Combine", key: "combine" },
        ...(LINK_PAUSED ? [] : [{ href: "/link", label: "Link", key: "link" as const }]),
        { href: "/leaderboard", label: "Leaderboard", key: "leaderboard" },
      ],
    },
    {
      label: "Explore",
      links: [
        { href: exploreHref, label: "Explore", key: "explore" },
        { href: "/directory", label: "Directory", key: "directory" },
      ],
    },
    {
      label: "Made Of",
      links: [
        { href: "/pricing", label: "Pricing", key: "pricing" },
        { href: "/about", label: "About", key: "about" },
      ],
    },
  ];
}

export function Header({
  current,
  exploreHref = "/explore/water",
  compact = false,
}: {
  current?: Current;
  exploreHref?: string;
  /** Compact header for game pages: hides the brand subtitle and tightens
   *  vertical rhythm so the play surface sits closer to the top of the
   *  viewport. Nav remains intact. */
  compact?: boolean;
}) {
  const groups = buildGroups(exploreHref);
  const [open, setOpen] = useState(false);
  // Dot on Combine while today's daily isn't done (T-0428). Hidden on
  // /combine itself, where the in-game mode button carries it instead.
  const dailyPending = useDailyPending() && current !== "combine";
  // Same for Link's daily (T-0477), once Link is in the nav.
  const hasLink = groups.some((g) => g.links.some((l) => l.key === "link"));
  const linkPending = useLinkDailyPending() && hasLink && current !== "link";
  const pathname = usePathname();
  const drawerId = useId();

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Escape and scrim taps are handled by ResponsiveSheet; lock the page
  // behind the sheet so a drag on the scrim doesn't scroll it.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  return (
    <header className={compact ? "compact" : undefined}>
      <div className="brand">
        <Link href="/" style={{ textDecoration: "none", color: "inherit" }}>
          <h1>Made Of</h1>
        </Link>
        {!compact && <span>Discover what the universe is made of.</span>}
      </div>
      <nav className="tabs" aria-label="Modes">
        {groups.map((g, gi) => (
          <Fragment key={g.label ?? gi}>
            {gi > 0 && <span className="tabsep" aria-hidden="true" />}
            {g.links.map((l) => (
              <Link
                key={l.key}
                href={l.href}
                className={current === l.key ? "on" : ""}
              >
                {l.label}
                {((l.key === "combine" && dailyPending) ||
                  (l.key === "link" && linkPending)) && (
                  <>
                    <span className="dailydot" aria-hidden="true" />
                    <span className="vh">, today&rsquo;s daily not played yet</span>
                  </>
                )}
              </Link>
            ))}
          </Fragment>
        ))}
        <span className="tabsep" aria-hidden="true" />
        <AuthNavLink />
        <ThemeToggle />
      </nav>
      <button
        type="button"
        className="navToggle"
        aria-expanded={open}
        aria-controls={drawerId}
        aria-label={open ? "Close menu" : "Open menu"}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={`navToggleBars ${open ? "open" : ""}`} aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        {(dailyPending || linkPending) && !open && (
          <span className="dailydot" aria-hidden="true" />
        )}
      </button>
      {/* Phone nav: bottom sheet like the Combine More menu (T-0419). */}
      <ResponsiveSheet
        open={open}
        onDismiss={() => setOpen(false)}
        ariaLabel="Site navigation"
        className="cbmoremenu navsheet"
      >
        <span className="k cbhelptitle">Menu</span>
        <nav className="navDrawerList" id={drawerId} aria-label="Modes">
          <NavDrawerMenu
            groups={groups.flatMap((g) =>
              g.label ? [{ label: g.label, links: g.links }] : [],
            )}
            current={current}
            dailyPending={dailyPending}
            linkPending={linkPending}
          />
        </nav>
        {/* Thumb-reachable close; the header X sits under the scrim (T-0422). */}
        <button type="button" className="cbh cbback" onClick={() => setOpen(false)}>
          Close
        </button>
      </ResponsiveSheet>
    </header>
  );
}
