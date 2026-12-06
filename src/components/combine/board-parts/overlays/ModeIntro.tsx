"use client";

import React from "react";
import { ResponsiveSheet } from "@/components/common/ResponsiveSheet";
import { Pictogram } from "@/pictograms/Pictogram";
import { MODE_META } from "./ModeThemePicker";

/** What a mode is about, shown the first time a player lands in it
 *  (T-0402). The picker rows are title-only, so this is where the mode
 *  gets explained. Seen-state is per mode in localStorage. */
export function ModeIntro({
  mode,
  onDismiss,
}: {
  mode: "endless" | "fast" | "daily";
  onDismiss: () => void;
}) {
  const m = MODE_META.find((x) => x.k === mode);
  if (!m) return null;
  return (
    <ResponsiveSheet open onDismiss={onDismiss} ariaLabel={`About ${m.name}`} className="cbmodeintro">
      <div className="cbmodeintro-in">
        <div className="cbmodeintro-head">
          <Pictogram name={`mode:${m.k}`} tier={m.tier} kind="object" pictogram={m.picto} />
          <div>
            <span className="cbmodeintro-k">New mode</span>
            <h3>{m.name}</h3>
          </div>
        </div>
        <ul>
          {m.about.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <button type="button" className="cbh cbh-primary" onClick={onDismiss}>
          Got it
        </button>
      </div>
    </ResponsiveSheet>
  );
}

const KEY = (mode: string) => `madeof:cbmodeintro:${mode}`;

export function modeIntroSeen(mode: string): boolean {
  try {
    return window.localStorage.getItem(KEY(mode)) === "1";
  } catch {
    return true;
  }
}

export function markModeIntroSeen(mode: string): void {
  try {
    window.localStorage.setItem(KEY(mode), "1");
  } catch {
    // ignore
  }
}
