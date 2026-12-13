"use client";

/**
 * Review one batch of proposals (T-0689, KB playbook 5.6): a card per
 * proposal showing the change in place, checkboxes, approve or reject the
 * selection (rejection takes a note the agent reads), or approve every
 * open one. Approval names each proposal's revision, so an agent's later
 * revise can't slip through unseen.
 */

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { SourceView } from "@/lib/kb-proposals/describe";
import { useAdminToast } from "../../../_toast";
import type { BatchJson, ProposalView } from "../../data";
import { Badge, ProposalChange, STATUS_COLOUR } from "../../ProposalChange";

const muted: React.CSSProperties = { color: "var(--muted)" };
const mono: React.CSSProperties = { fontFamily: "var(--mono, monospace)", fontSize: 12 };

export function BatchReview({
  batch,
  proposals,
  sources,
}: {
  batch: BatchJson;
  proposals: ProposalView[];
  sources: Record<string, SourceView>;
}) {
  const router = useRouter();
  const toast = useAdminToast();
  const open = useMemo(() => proposals.filter((p) => p.status === "open"), [proposals]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(open.map((p) => p.id)));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function send(path: string, body: unknown, done: (json: unknown) => string) {
    setBusy(true);
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.push((json as { message?: string; error?: string } | null)?.message ?? `Failed (${res.status})`);
      } else {
        toast.push(done(json), "info");
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const approve = (ids: string[]) =>
    send(
      `/api/admin/kb/batches/${batch.id}/approve`,
      { proposals: open.filter((p) => ids.includes(p.id)).map((p) => ({ id: p.id, revision: p.revision })) },
      (json) => {
        const outcomes = (json as { outcomes: Array<{ status: string }> }).outcomes;
        const n = (s: string) => outcomes.filter((o) => o.status === s).length;
        return `Applied ${n("applied")}` + (n("stale") ? `, ${n("stale")} stale` : "") + (n("failed") ? `, ${n("failed")} failed` : "");
      },
    );

  const reject = () =>
    send(`/api/admin/kb/batches/${batch.id}/reject`, { proposals: [...picked], note }, (json) => {
      setNote("");
      return `Rejected ${(json as { rejected: string[] }).rejected.length}`;
    });

  const revert = (id: string) =>
    send(`/api/admin/kb/proposals/${id}/revert`, {}, () => "Reverted");

  const pickedOpen = open.filter((p) => picked.has(p.id));
  const rejectable = proposals.filter((p) => picked.has(p.id) && ["open", "stale", "failed"].includes(p.status));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <section className="feat" style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "center", position: "sticky", top: 0, zIndex: 2 }}>
        <button type="button" className="btn primary" disabled={busy || !open.length} onClick={() => approve(open.map((p) => p.id))}>
          Approve all open ({open.length})
        </button>
        <button type="button" className="btn" disabled={busy || !pickedOpen.length} onClick={() => approve(pickedOpen.map((p) => p.id))}>
          Approve selected ({pickedOpen.length})
        </button>
        <input
          aria-label="Reason for rejecting"
          placeholder="Reason for rejecting (the agent reads it)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          style={{ flex: "1 1 240px", fontSize: 16, padding: "7px 10px", border: "1.5px solid var(--line)", borderRadius: 3, background: "var(--surface)", color: "var(--ink)" }}
        />
        <button type="button" className="btn danger" disabled={busy || !rejectable.length || note.trim().length < 3} onClick={reject}>
          Reject selected ({rejectable.length})
        </button>
      </section>

      {proposals.map((p) => (
        <section key={p.id} id={`p-${p.id}`} className="feat" style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, opacity: p.status === "withdrawn" ? 0.6 : 1 }}>
          <input
            type="checkbox"
            aria-label={`Select proposal ${p.seq}`}
            checked={picked.has(p.id)}
            disabled={!["open", "stale", "failed"].includes(p.status)}
            onChange={() => toggle(p.id)}
            style={{ width: 20, height: 20, marginTop: 2, flex: "none" }}
          />
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
              <span style={{ ...mono, ...muted }}>#{p.seq}</span>
              <strong>{p.view.href ? <a href={p.view.href}>{p.view.title}</a> : p.view.title}</strong>
              <span style={{ ...mono }}>{p.op}</span>
              <Badge text={p.status} colour={STATUS_COLOUR[p.status] ?? "var(--muted)"} />
              <Badge text={`class ${p.playClass}`} colour="var(--muted)" />
              {p.revision > 1 && <span style={{ ...mono, ...muted }}>revision {p.revision}</span>}
            </div>
            {p.view.detail && <div style={{ ...muted, fontSize: 13 }}>{p.view.detail}</div>}
            <ProposalChange p={p} sources={sources} />
            <div style={{ fontSize: 13 }}>
              <span style={muted}>Why: </span>
              {p.rationale}
            </div>
            {p.sources.length > 0 && (
              <div style={{ fontSize: 13 }}>
                <span style={muted}>Read: </span>
                {p.sources.map((c) => {
                  const s = sources[c];
                  return s?.url ? (
                    <a key={c} href={s.url} target="_blank" rel="noreferrer noopener" style={{ marginRight: 8 }}>
                      {c}
                    </a>
                  ) : (
                    <span key={c} style={{ marginRight: 8 }}>
                      {c}
                    </span>
                  );
                })}
              </div>
            )}
            {p.statusReason && <div style={{ fontSize: 13, color: STATUS_COLOUR[p.status] }}>{p.statusReason}</div>}
            {p.reviewNote && (
              <div style={{ fontSize: 13 }}>
                <span style={muted}>Review note: </span>
                {p.reviewNote}
              </div>
            )}
            {p.canRevert && (
              <div>
                <button type="button" className="btn" disabled={busy} onClick={() => revert(p.id)}>
                  Revert
                </button>
              </div>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
