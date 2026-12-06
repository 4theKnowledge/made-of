"use client";

import React from "react";
import { ResponsiveSheet } from "@/components/common/ResponsiveSheet";

/** Admin-only debug panel (More → Debug). Holds the "Show debug tools"
 *  switch for the floating board inspector, and is the scaffold for future
 *  runtime experiments
 *  (feature-flagged mechanic tweaks, dealer parameter overrides, etc).
 *  Empty today — the previous playtest mode/tray toggles were retired
 *  once soft bands became the sole progression mechanic. Rendering is
 *  gated on `isAdmin` in the TopBar/CombineBoard. */
export function DebugPanel({
  onDismiss,
  debugToolsOn,
  onToggleDebugTools,
}: {
  onDismiss: () => void;
  /** Whether the floating debug button (board inspector) is shown. */
  debugToolsOn: boolean;
  onToggleDebugTools: () => void;
}) {
  return (
    <ResponsiveSheet
      open
      onDismiss={onDismiss}
      ariaLabel="Debug panel"
      className="cbsoundm"
    >
      <span className="k">Debug</span>
      <div className="menugroup">
        <button
          type="button"
          className="menurow"
          role="switch"
          aria-checked={debugToolsOn}
          onClick={onToggleDebugTools}
        >
          <span className="nm">
            <b className="t">Show debug tools</b>
            <em>The floating debug button on the board</em>
          </span>
          <span className="menuswitch" aria-hidden="true" />
        </button>
      </div>
      <h3>No experiments active</h3>
      <p>
        This panel is a scaffold for admin-only runtime toggles. When an
        experiment ships, controls appear here.
      </p>
      <button type="button" className="cbh cbback" onClick={onDismiss}>
        Done
      </button>
    </ResponsiveSheet>
  );
}
