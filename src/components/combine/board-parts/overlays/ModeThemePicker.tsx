"use client";

/**
 * Mode + theme picker sheet. Matches SoundMenu's horizontally-scrolling
 * tile pattern: one row of mode tiles (Endless / Daily), one row of
 * theme tiles (published only). Daily tile greys out the theme row because
 * daily is always the admin-configured host theme.
 *
 * Confirm navigates via URL: /combine?t=<code>. Theme switching reloads
 * the page so the server can build the right per-theme bundles.
 */

import React, { useMemo, useState } from "react";
import type { Mode } from "@made-of/core/combine/types";
import { ResponsiveSheet } from "@/components/common/ResponsiveSheet";
import { useConfirm } from "@/components/common/useConfirm";
import { Pictogram } from "@/pictograms/Pictogram";
import type { Tier } from "@/db/schema";

export interface PickerTheme {
  code: string;
  label: string;
  description: string | null;
  pictogram: string | null;
  /** T-0217: current collection_version. Compared against the user's
   *  stored completion to decide whether to render the ✓ chip. */
  collectionVersion: number;
}

type PickerMode = "endless" | "fast" | "daily" | "tutorial";

export const MODE_META: Array<{
  k: Exclude<PickerMode, "tutorial">;
  name: string;
  /** Short summary, used for screen readers in the picker. */
  tag: string;
  /** What the mode is about, shown the first time a player lands in it
   *  (ModeIntro, T-0402). */
  about: string[];
  tier: Tier;
  picto: string;
}> = [
  {
    k: "endless",
    name: "Endless",
    tag: "Long run, collect, unlock",
    about: [
      "A long run with no finish line. Keep combining for as long as you can.",
      "Finish missions to level up. Each one has a turn limit, and missing one costs a life.",
      "Things you've never made before pay the most. Your best score is kept.",
    ],
    tier: "N",
    // Infinity loop
    picto: `<path class="l" d="M6 16c0-4 3-6 6-6s4 2 6 4 4 4 6 4 4-2 4-4-1-4-4-4-5 2-6 4-4 4-6 4-6-2-6-6"/>`,
  },
  // Fast is retired (T-0582): kept here so the engine's fast runs still
  // have a name, but `RETIRED_MODES` keeps it out of the picker.
  {
    k: "fast",
    name: "Fast",
    tag: "Score-only, 2-part recipes",
    about: [
      "A quick game that's all about the score.",
      "Only short recipes are in play, and there are no chapters or collection to worry about.",
      "Chain combines and beat your best.",
    ],
    tier: "P",
    // Lightning bolt
    picto: `<path class="k" d="M18 3l-11 15h7l-2 11 11-15h-7z"/>`,
  },
  {
    k: "daily",
    name: "Daily",
    tag: "Same for everyone · one go",
    about: [
      "One puzzle a day, the same for everyone.",
      "Make everything on today's list in as few turns as you can. Fewer turns ranks higher.",
      "Bonus items are optional. They only break ties.",
    ],
    tier: "C",
    // Calendar
    picto: `<rect class="b" x="5" y="7" width="22" height="22" rx="2"/><path class="l" d="M5 13h22M10 4v6M22 4v6"/><rect class="k" x="10" y="17" width="4" height="4"/>`,
  },
];

/** Modes no new run can start in (T-0582). The server refuses them too. */
export const RETIRED_MODES: ReadonlySet<PickerMode> = new Set<PickerMode>(["fast"]);

/** Default theme pictogram when a theme has no custom one. A simple
 *  stacked-books / collection icon. */
const DEFAULT_THEME_PICTO =
  `<rect class="b" x="4" y="7" width="24" height="5" rx="1"/>` +
  `<rect class="b" x="4" y="14" width="24" height="5" rx="1"/>` +
  `<rect class="b" x="4" y="21" width="24" height="5" rx="1"/>` +
  `<path class="l" d="M9 9v1M9 16v1M9 23v1"/>`;

interface Props {
  currentMode: Mode;
  currentDaily: string | null;
  currentTheme: string;
  dailyEnabled: boolean;
  /** T-0329: today's daily payload exists but its manifest is empty (admin
   *  pruning / solver gave up). Picker renders the Daily tile as disabled
   *  with a "Check back tomorrow" subtitle so the player can't launch an
   *  unwinnable run. */
  dailyManifestEmpty?: boolean;
  themes: PickerTheme[];
  /** T-0217 slice 3: theme codes the signed-in user has completed at the
   *  current `collectionVersion`. Renders a ✓ chip on matching tiles.
   *  Empty / undefined = no chips (signed-out or nothing completed yet). */
  completedThemes?: ReadonlySet<string>;
  onDismiss: () => void;
  /** Called with the chosen (mode, themeCode). Daily picks pass the daily
   *  host theme and the caller ignores themeCode for daily. */
  onConfirm: (mode: PickerMode, themeCode: string) => void;
  /** Restart the current run (current mode + theme). Only shown when the
   *  player hasn't changed their selection away from what's running. */
  onRestart?: () => void;
  /** The running run's score: Restart banks it first when above 0 (C43). */
  currentScore?: number;
  /** Share today's daily result. Only shown while viewing Daily mode and
   *  the daily is actually done. */
  onShareDaily?: () => void;
  dailyDone?: boolean;
  /** Launch the guided tutorial. Unlike the other modes, the tutorial
   *  card bypasses the confirm flow — tapping it dismisses the sheet and
   *  starts a fresh scripted run on the "everything" bundle immediately,
   *  because the tutorial is cross-theme and single-shot. */
  onStartTutorial?: () => void;
  /** Whether the player has already finished the tutorial. Only affects
   *  the card's subtitle copy ("New? Learn the basics." vs "Replay the
   *  tutorial."). */
  tutorialSeen?: boolean;
}

export function ModeThemePicker({
  currentMode,
  currentDaily,
  currentTheme,
  dailyEnabled,
  dailyManifestEmpty = false,
  themes,
  completedThemes,
  onDismiss,
  onConfirm,
  onRestart,
  currentScore = 0,
  onShareDaily,
  dailyDone,
  onStartTutorial,
  tutorialSeen = false,
}: Props) {
  // Actively-running mode (what the player is playing right now). Distinct
  // from `mode` below, which is the pending selection. Painted purple on
  // the matching tile so "what's running" stays legible even as the player
  // taps around to preview other modes.
  const currentPickerMode: PickerMode = currentDaily
    ? "daily"
    : currentMode === "tutorial"
      ? "tutorial"
      : "endless";
  // Pending selection defaults to the current mode, falling back to
  // "endless" when the player is in tutorial (there's no way to re-confirm
  // into tutorial from this picker — it's a bypass-click path below).
  const [mode, setMode] = useState<PickerMode>(
    currentPickerMode === "tutorial" ? "endless" : currentPickerMode,
  );
  const [theme, setTheme] = useState<string>(currentTheme);

  const visibleModes = useMemo(
    () =>
      MODE_META.filter((m) => !RETIRED_MODES.has(m.k) && (dailyEnabled || m.k !== "daily")),
    [dailyEnabled],
  );

  // Dirty against the actually-running mode. Important when
  // `currentMode === "tutorial"`: the pending `mode` defaults to "endless"
  // but the player isn't playing endless, so the confirm button should be
  // live rather than "Already playing this".
  const dirty = mode !== currentPickerMode || theme !== currentTheme;
  const confirmLabel =
    mode === "daily"
      ? dailyManifestEmpty
        ? "No daily today · check back tomorrow"
        : "Play today's daily"
      : `Play Endless · ${
          themes.find((t) => t.code === theme)?.label ?? theme
        }`;

  const canConfirm =
    mode === "daily"
      ? !dailyManifestEmpty
      : themes.some((t) => t.code === theme);
  const { confirm, dialog: confirmDialog } = useConfirm();

  return (
    <ResponsiveSheet
      open
      onDismiss={onDismiss}
      ariaLabel="Choose a mode and theme"
      className="cbmtp"
    >
      <style>{`
        /* T-0402: modes and themes are a single column of rows (icon,
           title, one-line description, radio dot), like the More menu. */
        .cbmtp .cbmtpList {
          display: flex;
          flex-direction: column;
          gap: 6px;
          width: 100%;
          padding: 2px;
          box-sizing: border-box;
        }
        .cbmtp .cbmtpTile {
          position: relative;
          display: grid;
          grid-template-columns: auto minmax(0, 1fr) auto;
          align-items: center;
          column-gap: 12px;
          width: 100%;
          min-height: 54px;
          padding: 7px 12px 7px 9px;
          box-sizing: border-box;
          border: 2px solid var(--ink);
          border-radius: 6px;
          background: var(--surface);
          color: var(--ink);
          font: inherit;
          text-align: left;
          cursor: pointer;
          box-shadow: 2px 2px 0 var(--ink);
          transition: transform .1s, box-shadow .1s;
        }
        .cbmtp .cbmtpTile .ic { width: 34px; height: 34px; }
        .cbmtp .cbmtpList[aria-label="Mode"] .cbmtpTile { min-height: 48px; }
        .cbmtp .cbmtpTile:hover:not(:disabled) {
          transform: translate(-1px,-1px);
          box-shadow: 3px 3px 0 var(--ink);
        }
        .cbmtp .cbmtpTxt { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
        .cbmtp .cbmtpTile b { font-size: 15px; line-height: 1.2; }
        .cbmtp .cbmtpTile .t {
          font-size: 12.5px;
          line-height: 1.3;
          color: var(--muted);
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }
        .cbmtp .cbmtpNow {
          margin-left: 6px;
          padding: 1px 5px;
          border-radius: 3px;
          background: var(--soft);
          color: var(--muted);
          font-family: var(--mono);
          font-size: 9.5px;
          font-weight: 400;
          letter-spacing: .06em;
          text-transform: uppercase;
          vertical-align: 2px;
        }
        .cbmtp .cbmtpDot {
          width: 18px;
          height: 18px;
          box-sizing: border-box;
          border: 2px solid var(--ink);
          border-radius: 50%;
          opacity: .45;
        }
        .cbmtp .cbmtpTile.on {
          border-color: var(--accent);
          background: color-mix(in srgb, var(--accent) 12%, var(--surface));
          box-shadow: 2px 2px 0 var(--accent);
        }
        .cbmtp .cbmtpTile.on .cbmtpDot {
          opacity: 1;
          border-color: var(--accent);
          background: radial-gradient(circle, var(--accent) 0 4px, transparent 4.5px);
        }
        .cbmtp .cbmtpTile:disabled { opacity: .4; cursor: not-allowed; }
        .cbmtp .k {
          display: block;
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: .06em;
          color: var(--muted);
          margin: 10px 2px 6px;
        }
        .cbmtp .cbmtpConfirm {
          margin-top: 14px;
          width: 100%;
        }
        /* T-0217 slice 3: completion mark on finished themes. */
        .cbmtp .cbmtpTileDone {
          position: absolute;
          top: -6px;
          right: -6px;
          width: 18px;
          height: 18px;
          border-radius: 50%;
          background: var(--ink);
          color: var(--bg);
          font-size: 11px;
          line-height: 18px;
          text-align: center;
          font-weight: 700;
          pointer-events: none;
          border: 1.5px solid var(--bg);
        }
        /* The tutorial isn't a mode you confirm; it starts at once. */
        .cbmtp .cbmtpTutLink {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          align-self: center;
          margin-top: 10px;
          padding: 6px 10px;
          border: 0;
          border-radius: 4px;
          background: none;
          color: var(--fg);
          font: inherit;
          font-size: 13.5px;
          font-weight: 600;
          text-decoration: underline;
          text-underline-offset: 3px;
          cursor: pointer;
        }
        .cbmtp .cbmtpTutLink:hover { background: var(--soft); }
        .cbmtp .cbmtpTutLink svg {
          width: 16px;
          height: 16px;
          fill: none;
          stroke: currentColor;
          stroke-width: 1.8;
          stroke-linejoin: round;
        }
        @media (max-height: 640px) {
          .cbmtp .cbmtpTile { min-height: 46px; padding: 4px 12px 4px 8px; }
          .cbmtp .cbmtpTile .ic { width: 30px; height: 30px; }
          .cbmtp .cbmtpTile .t { -webkit-line-clamp: 1; }
          .cbmtp .k { margin: 6px 2px 4px; }
          .cbmtp .cbmtpConfirm { margin-top: 10px; }
          .cbmtp .cbmtpTutLink { margin-top: 4px; padding: 4px 10px; }
        }
      `}</style>

      <span className="k">Mode</span>
      <div className="cbmtpList" role="radiogroup" aria-label="Mode">
        {visibleModes.map((m) => {
          const on = mode === m.k;
          const isCurrent = currentPickerMode === m.k;
          const dailyUnavailable = m.k === "daily" && dailyManifestEmpty;
          const tag = "Check back tomorrow";
          return (
            <button
              key={m.k}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`Mode: ${m.name}, ${m.tag}${isCurrent ? ", currently playing" : ""}${dailyUnavailable ? ", unavailable today" : ""}`}
              className={`cbmtpTile${on ? " on" : ""}`}
              onClick={() => setMode(m.k)}
              disabled={dailyUnavailable}
            >
              <Pictogram name={`mode:${m.k}`} tier={m.tier} kind="object" pictogram={m.picto} />
              <span className="cbmtpTxt">
                <b>
                  {m.name}
                  {isCurrent && <span className="cbmtpNow">Playing</span>}
                </b>
                {dailyUnavailable && <span className="t">{tag}</span>}
                {m.k === "daily" && !dailyUnavailable && !dailyDone && !isCurrent && (
                  <span className="t">
                    <span className="dailydot" aria-hidden="true" style={{ marginLeft: 0, marginRight: 5 }} />
                    Not played today
                  </span>
                )}
              </span>
              <span className="cbmtpDot" aria-hidden="true" />
            </button>
          );
        })}
      </div>

      <span className="k">
        Theme
        {mode === "daily" && (
          <span style={{ marginLeft: 8, textTransform: "none", letterSpacing: 0 }}>
            — fixed to today&rsquo;s daily
          </span>
        )}
      </span>
      <div className="cbmtpList" role="radiogroup" aria-label="Theme">
        {themes.length === 0 && (
          <span style={{ padding: 10, fontSize: 13, color: "var(--muted)" }}>
            No themes published yet.
          </span>
        )}
        {themes.map((t) => {
          const on = t.code === theme && mode !== "daily";
          const dim = mode === "daily";
          const done = completedThemes?.has(t.code) ?? false;
          // Mark the currently-running theme as `current` only when the
          // player is actually on it in endless (daily overrides the
          // theme row). Mirrors the mode-row rule so the two rows read with
          // the same language.
          const isCurrent =
            t.code === currentTheme &&
            !currentDaily &&
            currentPickerMode === "endless";
          return (
            <button
              key={t.code}
              type="button"
              role="radio"
              aria-checked={on}
              className={`cbmtpTile${on ? " on" : ""}`}
              onClick={() => setTheme(t.code)}
              disabled={dim}
              aria-label={`${done ? `${t.label}, completed` : t.label}${isCurrent ? ", currently playing" : ""}`}
            >
              {done && (
                <span className="cbmtpTileDone" aria-hidden="true">✓</span>
              )}
              <Pictogram
                name={`theme:${t.code}`}
                tier="M"
                kind="object"
                pictogram={t.pictogram ?? DEFAULT_THEME_PICTO}
              />
              <span className="cbmtpTxt">
                <b>
                  {t.label}
                  {isCurrent && <span className="cbmtpNow">Playing</span>}
                </b>
                {t.description && <span className="t">{t.description}</span>}
              </span>
              <span className="cbmtpDot" aria-hidden="true" />
            </button>
          );
        })}
      </div>

      <button
        type="button"
        className="cbh cbmtpConfirm"
        data-testid="combine-mode-confirm"
        onClick={() => onConfirm(mode, theme)}
        disabled={!canConfirm || !dirty}
        style={{
          padding: "10px 14px",
          border: `1.5px solid ${canConfirm && dirty ? "var(--accent)" : "var(--ink)"}`,
          borderRadius: 3,
          background: canConfirm && dirty ? "var(--accent)" : "var(--surface)",
          color: canConfirm && dirty ? "#fff" : "var(--muted)",
          cursor: canConfirm && dirty ? "pointer" : "default",
          fontWeight: 600,
        }}
      >
        {dirty ? confirmLabel : "Already playing this"}
      </button>
      {!dirty && onRestart && mode !== "daily" && (
        <button
          type="button"
          className="cbh"
          onClick={async () => {
            if (
              await confirm({
                title: "Restart this run?",
                // C43: a run with a score is banked before the restart.
                body:
                  currentScore > 0
                    ? `Your ${currentScore.toLocaleString()} points will be saved.`
                    : "Your board will be cleared.",
                confirmLabel: currentScore > 0 ? "Save and restart" : "Restart",
                destructive: true,
              })
            ) {
              onRestart();
            }
          }}
          style={{
            marginTop: 6,
            width: "100%",
            border: "1.5px solid var(--accent)",
            background: "var(--accent)",
            color: "#fff",
          }}
        >
          Restart current run
        </button>
      )}
      {!dirty && onShareDaily && mode === "daily" && dailyDone && (
        <button
          type="button"
          className="cbh"
          onClick={onShareDaily}
          style={{
            marginTop: 6,
            width: "100%",
            border: "1.5px solid var(--accent)",
            background: "var(--accent)",
            color: "#fff",
          }}
        >
          Share today&rsquo;s result
        </button>
      )}

      {onStartTutorial && currentPickerMode !== "tutorial" && (
        <button
          type="button"
          className="cbmtpTutLink"
          onClick={() => {
            onStartTutorial();
            onDismiss();
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 3.5v9.5l6-1.5 6 1.5V3.5L8 5zM8 5v6.5" />
          </svg>
          {tutorialSeen ? "Replay the tutorial" : "New here? Play the tutorial"}
        </button>
      )}
      <button
        type="button"
        className="cbh cbback"
        onClick={onDismiss}
        style={{ marginTop: 6, width: "100%" }}
      >
        Close
      </button>
      {confirmDialog}
    </ResponsiveSheet>
  );
}
