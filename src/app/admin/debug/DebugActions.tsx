"use client";

import { useState } from "react";
import { useAdminToast } from "../_toast";
import { UPDATE_EVENT } from "@/components/common/VersionWatcher";

const DISMISS_PREFIX = "update-toast-dismissed:";

export function DebugActions() {
  const toast = useAdminToast();

  const fireUpdateToast = () => {
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(DISMISS_PREFIX)) localStorage.removeItem(k);
      }
    } catch {
      /* ignore */
    }
    window.dispatchEvent(
      new CustomEvent(UPDATE_EVENT, {
        detail: { version: `test-${Date.now()}` },
      }),
    );
    toast.push("Update toast fired. Look bottom-right.", "info");
  };

  // Anonymous-account clean-up (T-0589): the cron's job, run by hand.
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const runAnonCleanup = async (live: boolean) => {
    if (live && !window.confirm("Delete idle anonymous accounts now? Only deletes if ANON_CLEANUP_ENABLED=1.")) return;
    setCleanupBusy(true);
    try {
      const res = await fetch(`/api/admin/accounts/anon-cleanup${live ? "?live=1" : ""}`, { method: "POST" });
      const r = await res.json();
      if (!res.ok) throw new Error(r.message ?? r.error ?? `HTTP ${res.status}`);
      toast.push(
        r.skipped === "locked"
          ? "Clean-up already running."
          : r.mode === "dry_run"
            ? `Dry run: ${r.candidates} anonymous account(s) would be deleted.`
            : `Deleted ${r.deleted} of ${r.candidates}; ${r.keptActive} active again, ${r.failed} failed${r.capped ? ", capped" : ""}.`,
        "info",
      );
    } catch (e) {
      toast.push(`Clean-up failed: ${e instanceof Error ? e.message : String(e)}`, "error");
    } finally {
      setCleanupBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div>
        <button type="button" className="btn" onClick={fireUpdateToast}>
          Fire update toast
        </button>
        <p style={{ margin: "6px 0 0", color: "var(--muted)", fontSize: 13.5 }}>
          Dispatches a synthetic version-drift event and clears any prior
          dismissals. Toast appears unless you&rsquo;re on <code>/combine</code>.
        </p>
      </div>
      <div>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn" disabled={cleanupBusy} onClick={() => runAnonCleanup(false)}>
            Anonymous clean-up: dry run
          </button>
          <button type="button" className="btn" disabled={cleanupBusy} onClick={() => runAnonCleanup(true)}>
            Run live
          </button>
        </div>
        <p style={{ margin: "6px 0 0", color: "var(--muted)", fontSize: 13.5 }}>
          Anonymous accounts with no activity for 12 months and no purchase. The
          daily cron runs the same job. Live deletes only when{" "}
          <code>ANON_CLEANUP_ENABLED=1</code>; otherwise it reports, like the dry run.
        </p>
      </div>
    </div>
  );
}
