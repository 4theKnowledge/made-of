import Link from "next/link";
import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { listBatches } from "@/lib/kb-proposals/engine";
import { auditTrends } from "@/lib/kb-proposals/audit-trend";
import { Breadcrumb } from "../Breadcrumb";
import { loadHistory } from "./data";
import { InboxApprove } from "./InboxApprove";
import { RevertButton } from "./RevertButton";
import { Badge, STATUS_COLOUR } from "./ProposalChange";
import { listTokens, tokenJson } from "@/lib/admin-tokens";
import { waitingText } from "@made-of/core/kb/op-words";
import { Tokens } from "./Tokens";

export const dynamic = "force-dynamic";

const TABS = [
  { key: "inbox", label: "Inbox" },
  { key: "history", label: "History" },
  { key: "audits", label: "Audits" },
  { key: "tokens", label: "Tokens" },
] as const;
type Tab = (typeof TABS)[number]["key"];

const muted: React.CSSProperties = { color: "var(--muted)" };
const mono: React.CSSProperties = { fontFamily: "var(--mono, monospace)", fontSize: 12 };
const cell: React.CSSProperties = { padding: "8px 12px", borderBottom: "1px solid var(--line)", verticalAlign: "top" };

const CLASS_WORD: Record<string, string> = { N: "neutral", L: "Link", C: "Combine" };

async function Inbox() {
  const batches = await listBatches({ open: true, limit: 100 });
  if (!batches.length) {
    return <p style={{ ...muted, padding: 24, textAlign: "center" }}>Nothing waiting. Proposals from agents land here.</p>;
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {batches.map((b) => {
        const pending = b.counts.open + b.counts.stale + b.counts.failed;
        return (
          <section key={b.id} className="feat" style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
            <div style={{ flex: "1 1 260px", minWidth: 0 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
                <strong>
                  <Link href={`/admin/kb/batches/${b.id}`}>{b.title}</Link>
                </strong>
                {b.taskId && <span style={mono}>{b.taskId}</span>}
              </div>
              <div style={{ ...muted, fontSize: 13 }}>
                <strong>{pending} to decide</strong>
                {waitingText(b.ops) ? `: ${waitingText(b.ops)}` : ""}
                {Object.entries(b.classes).map(([c, n]) => ` · ${n} ${CLASS_WORD[c] ?? c}`)}
                {b.counts.stale ? ` · ${b.counts.stale} stale` : ""}
                {b.counts.failed ? ` · ${b.counts.failed} failed` : ""}
                {b.counts.applied ? ` · ${b.counts.applied} applied` : ""} · by {b.client} ·{" "}
                {new Date(b.createdAt).toLocaleDateString()}
              </div>
              {b.summary && <div style={{ fontSize: 13, marginTop: 4 }}>{b.summary}</div>}
              {b.dependsOn.length > 0 && (
                <div style={{ ...muted, fontSize: 13, marginTop: 4 }}>
                  Depends on {b.dependsOn.length === 1 ? "another batch" : `${b.dependsOn.length} other batches`}: decide{" "}
                  {b.dependsOn.length === 1 ? "it" : "them"} first.
                </div>
              )}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <Link href={`/admin/kb/batches/${b.id}`} className="btn">
                Review {pending}
              </Link>
              {b.allNeutral && !b.dependsOn.length && <InboxApprove batchId={b.id} count={b.counts.open} />}
            </div>
          </section>
        );
      })}
    </div>
  );
}

async function History() {
  const { proposals } = await loadHistory(100);
  if (!proposals.length) return <p style={{ ...muted, padding: 24, textAlign: "center" }}>No decisions yet.</p>;
  return (
    <section className="feat" style={{ padding: 0, overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr style={{ textAlign: "left", ...muted, fontSize: 12 }}>
            <th style={cell}>When</th>
            <th style={cell}>Change</th>
            <th style={cell}>Outcome</th>
            <th style={cell} />
          </tr>
        </thead>
        <tbody>
          {proposals.map((p) => (
            <tr key={p.id}>
              <td style={{ ...cell, whiteSpace: "nowrap" }}>{new Date(p.updatedAt).toLocaleString()}</td>
              <td style={cell}>
                <Link href={`/admin/kb/batches/${p.batchId}#p-${p.id}`}>{p.view.title}</Link>{" "}
                <span style={{ ...mono, ...muted }}>{p.op}</span>
                {p.revertOf && <span style={muted}> · a revert</span>}
                {p.reviewNote && <div style={muted}>“{p.reviewNote}”</div>}
              </td>
              <td style={cell}>
                <Badge text={p.status} colour={STATUS_COLOUR[p.status] ?? "var(--muted)"} />
              </td>
              <td style={cell}>{p.canRevert && <RevertButton id={p.id} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

async function Audits() {
  const trends = await auditTrends();
  return (
    <section className="feat" style={{ padding: 0, overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr style={{ textAlign: "left", ...muted, fontSize: 12 }}>
            <th style={cell}>Audit</th>
            <th style={cell}>Findings</th>
            <th style={cell}>Over a week</th>
            <th style={cell}>By finding</th>
          </tr>
        </thead>
        <tbody>
          {trends.map((t) => {
            const delta = t.weekAgo === null ? null : t.total - t.weekAgo;
            return (
              <tr key={t.audit}>
                <td style={{ ...cell, ...mono }}>{t.audit}</td>
                <td style={{ ...cell, fontWeight: 700, fontSize: 16 }}>{t.total}</td>
                <td style={{ ...cell, color: delta === null ? "var(--muted)" : delta < 0 ? "var(--good)" : delta > 0 ? "var(--bad)" : "var(--muted)" }}>
                  {delta === null ? "no record yet" : `${delta > 0 ? "+" : ""}${delta} since ${t.weekAgoDay}`}
                </td>
                <td style={{ ...cell, ...muted }}>
                  {Object.entries(t.byCode)
                    .map(([c, n]) => `${c} ${n}`)
                    .join(" · ") || "none"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/** Tokens for the KB MCP in production (T-0690, playbook 4.4). */
async function TokensTab() {
  const rows = await listTokens();
  return <Tokens initial={rows.map((r) => tokenJson(r.token, { name: r.ownerName, email: r.ownerEmail }))} />;
}

/** The knowledge-base cockpit (T-0689, KB playbook 5.6): proposals agents
 *  filed, waiting for an admin; what was decided; and the audit counts. */
export default async function KbCockpit({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: raw } = await searchParams;
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : "inbox";
  return (
    <main className="wrap">
      <Header />
      <section className="phero">
        <Breadcrumb trail={[{ label: "Admin", href: "/admin" }, { label: "Proposals" }]} />
        <h2>Knowledge-base proposals</h2>
        <p>
          Agents never change the knowledge base. They file proposals here; nothing is written until you
          approve it. A batch of neutral changes (facts, evidence, sources, pictograms) ends no run and can
          be approved from this list.
        </p>
        <nav style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }} aria-label="Cockpit tabs">
          {TABS.map((t) => (
            <Link key={t.key} href={`/admin/kb?tab=${t.key}`} className={`btn${t.key === tab ? " primary" : ""}`} aria-current={t.key === tab ? "page" : undefined}>
              {t.label}
            </Link>
          ))}
        </nav>
      </section>
      {tab === "inbox" && <Inbox />}
      {tab === "history" && <History />}
      {tab === "audits" && <Audits />}
      {tab === "tokens" && <TokensTab />}
      <Footer />
    </main>
  );
}
