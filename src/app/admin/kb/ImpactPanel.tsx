"use client";

/**
 * The play-impact report for the selected proposals (T-0695, KB playbook
 * 5.7), above a batch with class L or C proposals. Blocking results disable
 * approval; warnings need a tick. Shows what changes per theme, which runs
 * would end, the Combine daily and Daily link days touched, and when to
 * approve.
 */

import Link from "next/link";
import type { ImpactReport } from "@/lib/kb-proposals/impact";

const muted: React.CSSProperties = { color: "var(--muted)" };
const small: React.CSSProperties = { fontSize: 13 };

function Findings({ title, colour, list }: { title: string; colour: string; list: ImpactReport["blocking"] }) {
  if (!list.length) return null;
  return (
    <div>
      <strong style={{ color: colour }}>{title}</strong>
      <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
        {list.map((f, i) => (
          <li key={`${f.code}-${i}`} style={small}>
            {f.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

const delta = (a: number, b: number) => (a === b ? String(a) : `${a} → ${b}`);

export function ImpactPanel({
  report,
  loading,
  ticked,
  onTick,
  outcomes,
}: {
  report: ImpactReport | null;
  loading: boolean;
  ticked: boolean;
  onTick: (v: boolean) => void;
  outcomes: Array<{ status: string; reason: string | null }> | null;
}) {
  if (!report) {
    return (
      <section className="feat" style={{ flexDirection: "row", gap: 10 }}>
        <span style={muted}>{loading ? "Working out the impact on play…" : "Select proposals to see their impact on play."}</span>
      </section>
    );
  }
  const notApplied = (outcomes ?? []).filter((o) => o.status !== "applied");
  const ending = report.runs.reduce((s, r) => s + r.count, 0);
  return (
    <section className="feat" style={{ flexDirection: "column", alignItems: "stretch", gap: 12, opacity: loading ? 0.6 : 1 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>Impact on play</h3>
        <span style={{ ...muted, ...small }}>
          for the selected proposals, measured by applying them and rolling back
          {loading ? " · updating…" : ""}
        </span>
      </div>

      {!report.blocking.length && !report.warnings.length && (
        <div style={{ ...small, color: "var(--good)" }}>No effect on play found: no run ends and no daily changes.</div>
      )}
      <Findings title="Blocking: fix these before approving" colour="var(--bad)" list={report.blocking} />
      <Findings title="Warnings" colour="var(--warn)" list={report.warnings} />
      {notApplied.length > 0 && (
        <div style={{ ...small, color: "var(--warn)" }}>
          {notApplied.length} of the selection would not apply now:{" "}
          {notApplied.map((o) => `${o.status} (${o.reason ?? "no reason"})`).join("; ")}
        </div>
      )}

      {report.themes.length > 0 && (
        <table style={{ borderCollapse: "collapse", ...small, width: "100%" }}>
          <thead>
            <tr style={{ ...muted, textAlign: "left" }}>
              <th style={{ padding: "4px 8px 4px 0" }}>Theme</th>
              <th style={{ padding: "4px 8px" }}>Members</th>
              <th style={{ padding: "4px 8px" }}>Recipes</th>
              <th style={{ padding: "4px 8px" }}>Promotes</th>
              <th style={{ padding: "4px 8px" }}>Ages</th>
              <th style={{ padding: "4px 8px" }}>Changes</th>
            </tr>
          </thead>
          <tbody>
            {report.themes.map((t) => (
              <tr key={t.theme} style={{ borderTop: "1px solid var(--line)", verticalAlign: "top" }}>
                <td style={{ padding: "4px 8px 4px 0" }}>
                  {t.label}
                  {!t.published && <span style={muted}> (unpublished)</span>}
                </td>
                <td style={{ padding: "4px 8px" }}>{delta(t.members.before, t.members.after)}</td>
                <td style={{ padding: "4px 8px" }}>{delta(t.recipes.before, t.recipes.after)}</td>
                <td style={{ padding: "4px 8px" }}>{delta(t.promotes.before, t.promotes.after)}</td>
                <td style={{ padding: "4px 8px" }}>{delta(t.ages.before, t.ages.after)}</td>
                <td style={{ padding: "4px 8px" }}>
                  {t.recipes.added.map((r) => (
                    <div key={`+${r}`} style={{ color: "var(--good)" }}>
                      + {r}
                    </div>
                  ))}
                  {t.recipes.removed.map((r) => (
                    <div key={`-${r}`} style={{ color: "var(--bad)" }}>
                      − {r}
                    </div>
                  ))}
                  {t.base.added.length > 0 && <div>Dealt now: {t.base.added.join(", ")}</div>}
                  {t.base.removed.length > 0 && <div>No longer dealt: {t.base.removed.join(", ")}</div>}
                  {t.unbuildable.length > 0 && <div style={{ color: "var(--bad)" }}>Can&rsquo;t be built: {t.unbuildable.join(", ")}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div style={small}>
        <strong>Runs:</strong>{" "}
        {ending
          ? `${ending} would end, banked first (${report.runs.map((r) => `${r.theme} ${r.mode}: ${r.count}`).join(", ")}).`
          : "none would end: runs play on the content they started on (T-0767)."}{" "}
        <span style={muted}>
          {report.activeRuns} active in all themes now (<Link href="/admin/combine/runs">see who</Link>).
          {ending ? " Approve Combine changes when few runs are active, and not in the hour before midnight." : ""}
        </span>
      </div>

      {report.combineDaily && (report.combineDaily.days.length > 0 || report.combineDaily.difficultyChanged) && (
        <div style={small}>
          <strong>Combine daily ({report.combineDaily.theme}):</strong>{" "}
          {report.combineDaily.days.map((d) => `${d.day}${d.open ? " (open)" : ""}: ${d.unreachable.join(", ")}`).join("; ") || "every scheduled day still works."}
          {report.combineDaily.difficultyChanged && ` Difficulty re-measure for ${report.combineDaily.itemsToRemeasure} items.`}
        </div>
      )}
      {report.dailyLink.length > 0 && (
        <div style={small}>
          <strong>Daily link:</strong>{" "}
          {report.dailyLink
            .map((d) => `${d.day}${d.open ? " (open)" : ""} ${d.start} to ${d.goal}: ${d.parBefore ?? "no route"} → ${d.parAfter ?? "no route"} moves`)
            .join("; ")}
        </div>
      )}
      {report.notes.map((n) => (
        <div key={n} style={{ ...small, ...muted }}>
          {n}
        </div>
      ))}

      {report.warnings.length > 0 && !report.blocking.length && (
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14 }}>
          <input type="checkbox" checked={ticked} onChange={(e) => onTick(e.target.checked)} style={{ width: 20, height: 20 }} />
          I&rsquo;ve read the warnings; approve with them.
        </label>
      )}
    </section>
  );
}
