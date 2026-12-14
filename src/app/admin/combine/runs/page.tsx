import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { listActiveCombineRuns, type AdminActiveRun, type RunContent } from "@/lib/admin-combine-runs";
import { Breadcrumb } from "../../Breadcrumb";

export const dynamic = "force-dynamic";

const cell: React.CSSProperties = { padding: "8px 14px", borderBottom: "1px solid var(--line)", verticalAlign: "top" };
const mono: React.CSSProperties = { fontFamily: "var(--mono, monospace)", fontSize: 12 };
const muted: React.CSSProperties = { color: "var(--muted)" };

const CONTENT: Record<RunContent, { label: string; colour: string; title: string }> = {
  current: { label: "current", colour: "var(--good)", title: "Plays the content live now" },
  older: { label: "older", colour: "var(--muted)", title: "Pinned before a later content change; keeps playing to the end" },
  unpinned: { label: "unpinned", colour: "var(--bad)", title: "Started before pinning: ends, banked first, on the next play-affecting approval" },
};

/** "3m ago" for a recent time; the date and time past a day. */
function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(iso).toLocaleString("en-GB", { timeZone: "UTC" }) + " UTC";
}

function summary(runs: AdminActiveRun[]): string {
  const by = new Map<string, number>();
  for (const r of runs) by.set(r.theme, (by.get(r.theme) ?? 0) + 1);
  const themes = [...by].map(([t, n]) => `${n} in ${t}`).join(", ");
  const older = runs.filter((r) => r.content === "older").length;
  const unpinned = runs.filter((r) => r.content === "unpinned").length;
  return `${runs.length} active${themes ? ` (${themes})` : ""}; ${older} on older content; ${unpinned} would end on the next play-affecting approval.`;
}

/** Combine → Active runs (T-0775): who is playing now, and on which
 *  content. Read-only. Players by handle only, never email or name. */
export default async function AdminCombineRunsPage() {
  const runs = await listActiveCombineRuns();
  const now = Date.now();
  return (
    <main className="wrap">
      <Header />
      <section className="phero">
        <Breadcrumb trail={[{ label: "Admin", href: "/admin" }, { label: "Combine" }, { label: "Active runs" }]} />
        <h2>Active runs</h2>
        <p>
          Every Combine run in progress, most recently played first. Each run plays on the content it started on, so
          approving a KB change ends none of them, except <em>unpinned</em> runs that started before pinning. Reload for
          the latest.
        </p>
        <p style={muted}>{summary(runs)}</p>
      </section>

      <section className="feat" style={{ padding: 0 }}>
        {runs.length === 0 ? (
          <p style={{ padding: 24, textAlign: "center", ...muted }}>No runs in progress.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", fontSize: 12, ...muted }}>
                  <th style={cell}>Player</th>
                  <th style={cell}>Game</th>
                  <th style={cell}>Last move</th>
                  <th style={cell}>Started</th>
                  <th style={cell}>Level</th>
                  <th style={cell}>Score</th>
                  <th style={cell}>Turns</th>
                  <th style={cell}>Content</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => {
                  const c = CONTENT[r.content];
                  return (
                    <tr key={r.id}>
                      <td style={cell}>
                        {r.guest ? <span style={muted}>guest</span> : r.handle ? `@${r.handle}` : <span style={muted}>no handle</span>}
                      </td>
                      <td style={cell}>
                        {r.theme} <span style={muted}>· {r.mode === "daily" ? `daily ${r.day ?? ""}` : r.mode}</span>
                      </td>
                      <td style={{ ...cell, whiteSpace: "nowrap" }}>{ago(r.updatedAt, now)}</td>
                      <td style={{ ...cell, whiteSpace: "nowrap" }}>{ago(r.createdAt, now)}</td>
                      <td style={{ ...cell, ...mono }}>{r.level ?? "–"}</td>
                      <td style={{ ...cell, ...mono }}>{r.score ?? "–"}</td>
                      <td style={{ ...cell, ...mono }}>{r.moves ?? "–"}</td>
                      <td style={{ ...cell, ...mono, color: c.colour }} title={c.title}>
                        {c.label}
                        {r.staleEngine && <span style={{ color: "var(--bad)" }}> · old engine</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Footer />
    </main>
  );
}
