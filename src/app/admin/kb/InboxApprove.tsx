"use client";

/**
 * Approve an all-neutral batch from the inbox without opening it (owner's
 * call, 13 Dec 2026). Reads the batch first and refuses if anything open
 * is not class N.
 */

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAdminToast } from "../_toast";

export function InboxApprove({ batchId, count }: { batchId: string; count: number }) {
  const router = useRouter();
  const toast = useAdminToast();
  const [busy, setBusy] = useState(false);

  async function go() {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/kb/batches/${batchId}`);
      if (!res.ok) return toast.push(`Couldn't read the batch (${res.status})`);
      const { proposals } = (await res.json()) as {
        proposals: Array<{ id: string; revision: number; status: string; playClass: string }>;
      };
      const open = proposals.filter((p) => p.status === "open");
      if (open.some((p) => p.playClass !== "N")) return toast.push("This batch now changes play: open it to review.");
      const ok = await fetch(`/api/admin/kb/batches/${batchId}/approve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proposals: open.map((p) => ({ id: p.id, revision: p.revision })) }),
      });
      const json = (await ok.json().catch(() => null)) as { outcomes?: Array<{ status: string }>; message?: string } | null;
      if (!ok.ok) return toast.push(json?.message ?? `Failed (${ok.status})`);
      const applied = json?.outcomes?.filter((o) => o.status === "applied").length ?? 0;
      const other = (json?.outcomes?.length ?? 0) - applied;
      toast.push(`Applied ${applied}${other ? `; ${other} need a look` : ""}`, other ? "error" : "info");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" className="btn primary" disabled={busy} onClick={go}>
      {busy ? "Applying…" : `Approve ${count}`}
    </button>
  );
}
