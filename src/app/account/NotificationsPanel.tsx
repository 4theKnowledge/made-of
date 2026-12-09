"use client";

import { useState } from "react";
import type { NotificationPref } from "@/lib/notifications/kinds";

/**
 * Account → Notifications (T-0429). One row per kind × channel; today that
 * is just the daily reminder email. Writes an explicit choice on every
 * toggle, so a later change to the default never flips a player who chose.
 */
export function NotificationsPanel({
  initialPrefs,
  emailVerified,
  timezone,
}: {
  initialPrefs: NotificationPref[];
  emailVerified: boolean;
  timezone: string | null;
}) {
  const [prefs, setPrefs] = useState(initialPrefs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const daily = prefs.find((p) => p.kind === "daily_reminder" && p.channel === "email");

  async function toggle(p: NotificationPref) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/account/notifications", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: p.kind, channel: p.channel, enabled: !p.enabled }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const j = (await res.json()) as { prefs: NotificationPref[] };
      setPrefs(j.prefs);
    } catch {
      setError("Couldn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!daily) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", gap: 16, alignItems: "flex-start", justifyContent: "space-between" }}>
        <div>
          <b>Daily reminder email</b>
          <p style={{ color: "var(--muted)", fontSize: 13, margin: "4px 0 0", maxWidth: 460 }}>
            One email on days you haven&rsquo;t opened the daily, a couple of hours after you
            usually play (6pm if we don&rsquo;t know yet). Never between 10pm and 8am.
          </p>
        </div>
        <button
          type="button"
          className="btn popsw"
          aria-pressed={daily.enabled}
          aria-label={`Daily reminder email: ${daily.enabled ? "on" : "off"}. Click to turn ${daily.enabled ? "off" : "on"}.`}
          onClick={() => toggle(daily)}
          disabled={busy}
          style={{ display: "inline-flex", alignItems: "center", gap: 7, flex: "none" }}
        >
          <span className="dot" aria-hidden="true" />
          {daily.enabled ? "On" : "Off"}
        </button>
      </div>
      {daily.enabled && !emailVerified && (
        <p style={{ color: "var(--warn)", fontSize: 13, margin: 0 }}>
          Verify your email above to start getting reminders.
        </p>
      )}
      <p style={{ color: "var(--muted)", fontSize: 12, margin: 0 }}>
        Times use {timezone ? <code>{timezone}</code> : "your device's timezone once you've signed in on it"}.
      </p>
      {error && <p style={{ color: "var(--bad)", fontSize: 13, margin: 0 }}>{error}</p>}
    </div>
  );
}
