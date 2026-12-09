"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useSession } from "@/lib/auth-client";
import { ThemeIcon, themeLabel, useThemeToggle } from "./ThemeToggle";

/** Keys of the grouped nav links that get a row icon. */
export type NavIconKey =
  | "combine"
  | "link"
  | "leaderboard"
  | "explore"
  | "directory"
  | "pricing"
  | "about";

export type DrawerLink = { href: string; label: string; key: string };
export type DrawerGroup = { label: string; links: DrawerLink[] };

/** 24×24 stroke icons, drawn to match the Combine More menu set. */
const ICONS: Record<NavIconKey, ReactNode> = {
  combine: (
    <>
      <path d="M4 4h6v6H4zM14 14h6v6h-6z" />
      <path d="M17 4v6M14 7h6" />
    </>
  ),
  link: (
    <>
      <circle cx="5.5" cy="12" r="2.5" />
      <circle cx="18.5" cy="12" r="2.5" />
      <path d="M8 12h8M13 9l3 3-3 3" />
    </>
  ),
  leaderboard: <path d="M3 20h18M4 20v-7h5v7M9.5 20V8h5v12M15 20v-10h5v10" />,
  explore: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M15.5 8.5l-2 5-5 2 2-5z" />
    </>
  ),
  directory: <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />,
  pricing: (
    <>
      <path d="M3 12V3h9l9 9-9 9z" />
      <circle cx="7.5" cy="7.5" r="1.5" />
    </>
  ),
  about: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5v.01" />
    </>
  ),
};

function Row({
  href,
  label,
  icon,
  on,
  dot,
}: {
  href: string;
  label: string;
  icon: ReactNode;
  on?: boolean;
  /** Show the "today's daily not played" dot (T-0428). */
  dot?: boolean;
}) {
  return (
    <Link
      href={href}
      className={`menurow${on ? " on" : ""}`}
      aria-current={on ? "page" : undefined}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {icon}
      </svg>
      <span className="nm">
        <b className="t">{label}</b>
      </span>
      {dot && (
        <>
          <span className="dailydot" aria-hidden="true" />
          <span className="vh">Today&rsquo;s daily not played yet</span>
        </>
      )}
    </Link>
  );
}

/**
 * Phone nav drawer, laid out like the Combine More menu (T-0417): a quick
 * tile row (Home, Theme, Account), then one section per nav group with
 * icon rows. Desktop tabs are rendered separately by Header.
 */
export function NavDrawerMenu({
  groups,
  current,
  dailyPending = false,
  linkPending = false,
}: {
  groups: DrawerGroup[];
  current?: string;
  /** Today's daily not finished on this device (T-0428). */
  dailyPending?: boolean;
  /** Same for Link's daily (T-0477); already false off-nav and on /link. */
  linkPending?: boolean;
}) {
  const { theme, cycle } = useThemeToggle();
  const { data: session, isPending } = useSession();
  const signedIn = !!session;
  const isAdmin =
    (session?.user as { role?: string } | undefined)?.role === "admin";

  return (
    <>
      <div className="menutiles">
        <Link
          href="/"
          className="menutile"
          aria-current={current === "home" ? "page" : undefined}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10" />
          </svg>
          <span>Home</span>
        </Link>
        <button
          type="button"
          className="menutile"
          onClick={cycle}
          aria-label={`Appearance: ${themeLabel(theme)}. Click to change.`}
          title={`Appearance: ${themeLabel(theme)}`}
        >
          <ThemeIcon theme={theme} />
          <span>{themeLabel(theme)}</span>
        </button>
        <Link
          href={signedIn ? "/account" : "/sign-in"}
          className="menutile"
          aria-current={current === "account" ? "page" : undefined}
          // SSR/pending: hold the slot so the grid doesn't jump on hydrate.
          style={isPending ? { visibility: "hidden" } : undefined}
          aria-hidden={isPending || undefined}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21c1.5-4 5-6 8-6s6.5 2 8 6" />
          </svg>
          <span>{signedIn ? "Account" : "Sign in"}</span>
        </Link>
      </div>

      {groups.map((g) => (
        <div
          key={g.label}
          className="menugroup menusection"
          role="group"
          aria-label={g.label}
        >
          <span className="navGroupH" aria-hidden="true">
            {g.label}
          </span>
          {g.links.map((l) => (
            <Row
              key={l.key}
              href={l.href}
              label={l.label}
              icon={ICONS[l.key as NavIconKey]}
              on={current === l.key}
              dot={
                (dailyPending && l.key === "combine" && current !== "combine") ||
                (linkPending && l.key === "link")
              }
            />
          ))}
        </div>
      ))}

      {isAdmin && (
        <div className="menugroup menusection" role="group" aria-label="Admin">
          <Row
            href="/admin"
            label="Admin"
            icon={<path d="M12 3l9 4-9 4-9-4 9-4zM3 11l9 4 9-4M3 15l9 4 9-4" />}
          />
        </div>
      )}
    </>
  );
}
