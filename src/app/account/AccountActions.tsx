"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signOut } from "@/lib/auth-client";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";

export function AccountActions() {
  const router = useRouter();
  const [busy, setBusy] = useState<"out" | "del" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  async function doSignOut() {
    setBusy("out");
    await signOut();
    router.push("/");
    router.refresh();
  }

  async function doDelete() {
    setConfirmOpen(false);
    setBusy("del");
    setError(null);
    const res = await fetch("/api/account", { method: "DELETE" });
    if (!res.ok) {
      setBusy(null);
      setError("Could not delete account. Try again later.");
      return;
    }
    // Clear the now-stale session cookie before leaving the page, otherwise
    // the next request still looks signed in via the cookie cache.
    await signOut().catch(() => {});
    router.push("/");
    router.refresh();
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, alignItems: "flex-start" }}>
      <button
        type="button"
        className="btn"
        onClick={doSignOut}
        disabled={busy !== null}
      >
        {busy === "out" ? "Signing out…" : "Sign out"}
      </button>
      <button
        type="button"
        onClick={() => setConfirmOpen(true)}
        disabled={busy !== null}
        style={{
          background: "none",
          border: "1px solid var(--line)",
          color: "var(--bad)",
          padding: "8px 14px",
          borderRadius: 6,
          cursor: "pointer",
          font: "inherit",
        }}
      >
        {busy === "del" ? "Deleting…" : "Delete account"}
      </button>
      {error && (
        <p style={{ color: "var(--bad)", fontSize: 13, margin: 0 }}>{error}</p>
      )}
      <ConfirmDialog
        open={confirmOpen}
        title="Delete your account?"
        body="This deletes your account, sign-in data, collection and unfinished runs. Finished scores stay with nothing linking them to you. This can't be undone."
        confirmLabel="Delete account"
        destructive
        onConfirm={doDelete}
        onDismiss={() => setConfirmOpen(false)}
      />
    </div>
  );
}
