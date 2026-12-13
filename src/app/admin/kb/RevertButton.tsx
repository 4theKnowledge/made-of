"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAdminToast } from "../_toast";

/** Undo an applied proposal (T-0689): refused if it has changed since. A
 *  neutral one is undone at once; one that changes play is filed as a new
 *  proposal to review with its impact report (T-0695). */
export function RevertButton({ id }: { id: string }) {
  const router = useRouter();
  const toast = useAdminToast();
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/kb/proposals/${id}/revert`, { method: "POST" });
      const json = (await res.json().catch(() => null)) as { message?: string; applied?: boolean; batchId?: string } | null;
      if (res.ok && json?.applied === false && json.batchId) {
        toast.push("Filed the undo as a new proposal: review its impact", "info");
        router.push(`/admin/kb/batches/${json.batchId}`);
        return;
      }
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
