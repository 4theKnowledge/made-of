"use client";

import { useState } from "react";
import type { AdminAuditRow } from "@/lib/admin-audit";

const cell: React.CSSProperties = { padding: "8px 14px", borderBottom: "1px solid var(--line)", verticalAlign: "top" };
const mono: React.CSSProperties = { fontFamily: "var(--mono, monospace)", fontSize: 12 };

/** Status colour: green for 2xx, the warning ink for refusals and errors. */
function statusColour(status: number | null): string {
  if (status === null) return "var(--muted)";
  return status < 400 ? "var(--good)" : "var(--bad)";
}

export function AuditLog({ initial, initialNext }: { initial: AdminAuditRow[]; initialNext: number | null }) {
  const [rows, setRows] = useState(initial);
  const [next, setNext] = useState(initialNext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function more() {
    if (next === null) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/audit?limit=100&before=${next}`);
      if (!res.ok) throw new Error(`request_failed_${res.status}`);
      const page = (await res.json()) as { entries: AdminAuditRow[]; nextBefore: number | null };
      setRows((r) => [...r, ...page.entries]);
      setNext(page.nextBefore);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (rows.length === 0) {
    return <p style={{ padding: 24, color: "var(--muted)", textAlign: "center" }}>No admin changes yet.</p>;
  }

  return (
    <div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--muted)", fontSize: 12 }}>
              <th style={cell}>When</th>
              <th style={cell}>Who</th>
              <th style={cell}>Change</th>
              <th style={cell}>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={{ ...cell, whiteSpace: "nowrap" }}>{new Date(r.createdAt).toLocaleString()}</td>
                <td style={cell}>{r.userName || r.userEmail || <span style={{ color: "var(--muted)" }}>deleted account</span>}</td>
                <td style={{ ...cell, ...mono }}>
                  <strong>{r.method}</strong> {r.path}
                  {r.client && <span style={{ color: "var(--muted)" }}> · {r.client}</span>}
                  {r.tokenLabel && <span style={{ color: "var(--muted)" }}> · token “{r.tokenLabel}”</span>}
                  {r.proposalId && (
                    <>
                      {" "}
                      · <a href={`/admin/kb/proposals/${r.proposalId}`}>proposal</a>
                    </>
                  )}
                </td>
                <td style={{ ...cell, ...mono, color: statusColour(r.status) }}>{r.status ?? "…"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ padding: "12px 14px", display: "flex", gap: 12, alignItems: "center" }}>
        {next !== null && (
          <button type="button" className="btn" onClick={more} disabled={busy}>
            {busy ? "Loading…" : "Load more"}
          </button>
        )}
        <span style={{ fontSize: 12, color: "var(--muted)" }}>{rows.length} shown</span>
        {error && <span style={{ fontSize: 12, color: "var(--bad)" }}>Couldn’t load more: {error}</span>}
      </div>
    </div>
  );
}
