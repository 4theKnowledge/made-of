"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAdminToast } from "../_toast";

/** Undo an applied edit (T-0689): refused if it has changed since. */
export function RevertButton({ id }: { id: string }) {
  const router = useRouter();
  const toast = useAdminToast();
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/kb/proposals/${id}/revert`, { method: "POST" });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      toast.push(res.ok ? "Reverted" : (json?.message ?? `Failed (${res.status})`), res.ok ? "info" : "error");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className="btn" disabled={busy} onClick={go}>
      Revert
    </button>
  );
}
