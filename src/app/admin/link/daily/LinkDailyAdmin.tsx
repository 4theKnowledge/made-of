"use client";

import { useState } from "react";
import type { ScheduleDay } from "@/graph/link-schedule";
import { useAdminToast } from "../../_toast";

const ERRORS: Record<string, string> = {
  locked: "That day is open for some players, so it can't change.",
  pair_used: "That pair is already used on another day.",
  unknown_item: "No item with that slug.",
  same_item: "Start and goal must differ.",
  hub_item: "Hub items can't be a start or goal.",
  unreachable: "The goal can't be reached from the start.",
  par_out_of_range: "Par is out of range.",
};

const cell: React.CSSProperties = { padding: "8px 10px", borderBottom: "1px solid var(--line)", verticalAlign: "top" };

export function LinkDailyAdmin({ initialRows }: { initialRows: ScheduleDay[] }) {
  const [rows, setRows] = useState(initialRows);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ start: "", goal: "" });
  const [rerolls, setRerolls] = useState<Record<string, number>>({});
  const toast = useAdminToast();

  const call = async (day: string, method: "PUT" | "DELETE", body?: object) => {
    setBusy(day);
    try {
      const res = await fetch(`/api/admin/link/daily/${day}`, {
        method,
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const j = (await res.json().catch(() => ({}))) as { row?: ScheduleDay; error?: string; par?: number };
      if (!res.ok || !j.row) {
        const msg = ERRORS[j.error ?? ""] ?? `Request failed (${res.status}).`;
        toast.push(j.par != null ? `${msg} (par ${j.par})` : msg, "error");
        return false;
      }
      setRows((rs) => rs.map((r) => (r.day === day ? j.row! : r)));
      return true;
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="feat" style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
        <thead>
          <tr style={{ textAlign: "left", fontSize: 11, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--muted)" }}>
            <th style={cell}>Day</th>
            <th style={cell}>Start → goal</th>
            <th style={cell}>Par</th>
            <th style={cell}>State</th>
            <th style={cell}>Played</th>
            <th style={cell} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.day} style={{ opacity: busy === r.day ? 0.5 : 1 }}>
              <td style={{ ...cell, whiteSpace: "nowrap", fontFamily: "var(--mono)" }}>
                {r.day}
                <div style={{ color: "var(--muted)", fontSize: 12 }}>#{r.n}</div>
              </td>
              <td style={cell}>
                {editing === r.day ? (
                  <form
                    style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (await call(r.day, "PUT", form)) setEditing(null);
                    }}
                  >
                    <input
                      aria-label="Start slug"
                      placeholder="start slug"
                      value={form.start}
                      onChange={(e) => setForm({ ...form, start: e.target.value })}
                    />
                    <input
                      aria-label="Goal slug"
                      placeholder="goal slug"
                      value={form.goal}
                      onChange={(e) => setForm({ ...form, goal: e.target.value })}
                    />
                    <button className="btn" type="submit" disabled={busy != null}>
                      Save
                    </button>
                    <button className="btn" type="button" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <a href={`/i/${r.startSlug}`}>{r.start}</a> → <a href={`/i/${r.goalSlug}`}>{r.goal}</a>
                  </>
                )}
              </td>
              <td style={{ ...cell, fontFamily: "var(--mono)" }}>{r.par}</td>
              <td style={{ ...cell, whiteSpace: "nowrap" }}>
                {r.pinned ? "Stored" : "Auto"}
                {r.locked ? <span style={{ color: "var(--muted)" }}> · locked</span> : null}
              </td>
              <td style={{ ...cell, fontFamily: "var(--mono)", whiteSpace: "nowrap" }}>
                {r.solved + r.gaveUp > 0 ? `${r.solved} solved · ${r.gaveUp} gave up` : "—"}
              </td>
              <td style={{ ...cell, whiteSpace: "nowrap" }}>
                {r.locked || editing === r.day ? null : (
                  <span style={{ display: "inline-flex", gap: 6 }}>
                    {!r.pinned && (
                      <button className="btn" type="button" disabled={busy != null} onClick={() => call(r.day, "PUT", { pin: true })}>
                        Pin
                      </button>
                    )}
                    <button
                      className="btn"
                      type="button"
                      disabled={busy != null}
                      onClick={async () => {
                        const n = (rerolls[r.day] ?? 0) + 1;
                        setRerolls({ ...rerolls, [r.day]: n });
                        await call(r.day, "PUT", { reroll: n });
                      }}
                    >
                      Re-roll
                    </button>
                    <button
                      className="btn"
                      type="button"
                      disabled={busy != null}
                      onClick={() => {
                        setForm({ start: r.startSlug, goal: r.goalSlug });
                        setEditing(r.day);
                      }}
                    >
                      Set
                    </button>
                    {r.pinned && (
                      <button className="btn danger" type="button" disabled={busy != null} onClick={() => call(r.day, "DELETE")}>
                        Clear
                      </button>
                    )}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
