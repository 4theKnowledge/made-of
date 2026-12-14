"use client";

/**
 * Review one batch of proposals (T-0689, KB playbook 5.6): a card per
 * proposal showing the change in place, checkboxes, approve or reject the
 * selection (rejection takes a note the agent reads), or approve every
 * open one. Approval names each proposal's revision, so an agent's later
 * revise can't slip through unseen. A selection with class L or C
 * proposals (T-0695) shows its impact report first and is approved against
 * it: blocking results disable approval, warnings need a tick, and approval
 * names the report's key.
 */

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { ItemName, SourceView } from "@/lib/kb-proposals/describe";
import type { ImpactReport } from "@/lib/kb-proposals/impact";
import { useAdminToast } from "../../../_toast";
import type { BatchJson, ProposalView } from "../../data";
import { Badge, ProposalChange, STATUS_COLOUR, Tile } from "../../ProposalChange";
import { ImpactPanel } from "../../ImpactPanel";

const muted: React.CSSProperties = { color: "var(--muted)" };

const DECIDABLE = new Set(["open", "stale", "failed"]);
/** The batch page's status filter (T-0755). */
const FILTERS = [
  { key: "todo", label: "To decide", has: (s: string) => DECIDABLE.has(s) },
  { key: "applied", label: "Applied", has: (s: string) => s === "applied" },
  { key: "rejected", label: "Rejected", has: (s: string) => s === "rejected" },
  { key: "withdrawn", label: "Withdrawn", has: (s: string) => s === "withdrawn" },
  { key: "all", label: "All", has: () => true },
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];
const mono: React.CSSProperties = { fontFamily: "var(--mono, monospace)", fontSize: 12 };

export function BatchReview({
  batch,
  proposals,
  sources,
  items,
}: {
  batch: BatchJson;
  proposals: ProposalView[];
  sources: Record<string, SourceView>;
  items: Record<string, ItemName>;
}) {
  const router = useRouter();
  const toast = useAdminToast();
  const open = useMemo(() => proposals.filter((p) => p.status === "open"), [proposals]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(open.map((p) => p.id)));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ImpactReport | null>(null);
  const [outcomes, setOutcomes] = useState<Array<{ status: string; reason: string | null }> | null>(null);
  const [loading, setLoading] = useState(false);
  const [ticked, setTicked] = useState(false);
  // T-0755: a status filter, defaulting to what's still to decide.
  const [filterKey, setFilter] = useState<FilterKey | null>(null);
  const counts = useMemo(
    () => Object.fromEntries(FILTERS.map((x) => [x.key, proposals.filter((p) => x.has(p.status)).length])) as Record<FilterKey, number>,
    [proposals],
  );
  const filter: FilterKey =
    filterKey && (filterKey === "all" || counts[filterKey] > 0) ? filterKey : counts.todo > 0 ? "todo" : "all";
  const shown = useMemo(() => proposals.filter((p) => FILTERS.find((x) => x.key === filter)!.has(p.status)), [proposals, filter]);
  // A link to one proposal (#p-<id>, from the History list) shows it,
  // whatever its status, then scrolls to it.
  useEffect(() => {
    const id = window.location.hash.startsWith("#p-") ? window.location.hash.slice(3) : null;
    const p = id ? proposals.find((x) => x.id === id) : null;
    if (!p || FILTERS.find((x) => x.key === "todo")!.has(p.status)) return;
    setFilter("all");
    requestAnimationFrame(() => document.getElementById(`p-${id}`)?.scrollIntoView());
  }, [proposals]);

  const pickedOpen = open.filter((p) => picked.has(p.id));
  const needsReport = pickedOpen.some((p) => p.playClass !== "N");
  const hasPlay = open.some((p) => p.playClass !== "N");
  const selectionKey = pickedOpen.map((p) => `${p.id}:${p.revision}`).join(",");

  // The report follows the selection: approving a subset is measured as that subset.
  useEffect(() => {
    if (!needsReport) {
      setReport(null);
      return;
    }
    let live = true;
    setLoading(true);
    const ids = selectionKey
      .split(",")
      .map((x) => x.split(":")[0])
      .join(",");
    fetch(`/api/admin/kb/batches/${batch.id}/impact?ids=${ids}`)
      .then((r) => r.json())
      .then((json: { report?: ImpactReport; outcomes?: Array<{ status: string; reason: string | null }> }) => {
        if (!live) return;
        setReport(json.report ?? null);
        setOutcomes(json.outcomes ?? null);
        setTicked(false);
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [batch.id, needsReport, selectionKey]);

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

  async function approve(ids: string[]) {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/kb/batches/${batch.id}/approve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          proposals: open.filter((p) => ids.includes(p.id)).map((p) => ({ id: p.id, revision: p.revision })),
          impactKey: report?.key ?? null,
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | { outcomes?: Array<{ status: string }>; invalidatedRuns?: number; report?: ImpactReport; message?: string }
        | null;
      if (!res.ok) {
        // The report changed under us (or blocks): show the new one, untick.
        if (json?.report) {
          setReport(json.report);
          setTicked(false);
        }
        toast.push(json?.message ?? `Failed (${res.status})`);
      } else {
        const done = json?.outcomes ?? [];
        const n = (s: string) => done.filter((o) => o.status === s).length;
        const runs = json?.invalidatedRuns ? `; ${json.invalidatedRuns} runs ended` : "";
        toast.push(`Applied ${n("applied")}` + (n("stale") ? `, ${n("stale")} stale` : "") + (n("failed") ? `, ${n("failed")} failed` : "") + runs, "info");
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const reportBlocks = needsReport && (!report || loading || report.blocking.length > 0 || (report.warnings.length > 0 && !ticked));

  const reject = () =>
    send(`/api/admin/kb/batches/${batch.id}/reject`, { proposals: [...picked], note }, (json) => {
      setNote("");
      return `Rejected ${(json as { rejected: string[] }).rejected.length}`;
    });

  const revert = (id: string) =>
    send(`/api/admin/kb/proposals/${id}/revert`, {}, (json) => {
      const r = json as { applied: boolean; batchId: string };
      if (r.applied) return "Reverted";
      router.push(`/admin/kb/batches/${r.batchId}`);
      return "Filed the undo as a new proposal: review its impact";
    });

  const rejectable = proposals.filter((p) => picked.has(p.id) && ["open", "stale", "failed"].includes(p.status));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <section className="feat" style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "center", position: "sticky", top: 0, zIndex: 2 }}>
        {!hasPlay && (
          <button type="button" className="btn primary" disabled={busy || !open.length} onClick={() => approve(open.map((p) => p.id))}>
            Approve all open ({open.length})
          </button>
        )}
        <button
          type="button"
          className={hasPlay ? "btn primary" : "btn"}
          disabled={busy || !pickedOpen.length || reportBlocks}
          onClick={() => approve(pickedOpen.map((p) => p.id))}
        >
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

      {hasPlay && <ImpactPanel report={needsReport ? report : null} loading={loading} ticked={ticked} onTick={setTicked} outcomes={outcomes} />}

      <div role="group" aria-label="Show" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {FILTERS.filter((x) => x.key === "all" || counts[x.key] > 0).map((x) => (
          <button
            key={x.key}
            type="button"
            className={filter === x.key ? "btn primary" : "btn"}
            aria-pressed={filter === x.key}
            onClick={() => setFilter(x.key)}>
            {x.label} ({counts[x.key]})
          </button>
        ))}
      </div>

      {shown.map((p) => (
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
            {p.view.ends && <LinkEnds ends={p.view.ends} />}
            {p.view.citedBy && <CitedBy titles={p.view.citedBy} />}
            <ProposalChange p={p} sources={sources} items={items} />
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

type Ends = NonNullable<ProposalView["view"]["ends"]>;

/** The link a proposal applies to (T-0753): its two items as tiles with the
 *  link's word between. */
function LinkEnds({ ends }: { ends: Ends }) {
  const end = (t: Ends["from"]) => (
    <a href={`/admin/items/${t.id}`} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, width: 96, fontSize: 13, textAlign: "center" }}>
      <Tile svg={t.pictogram ?? t.fallback} tier={t.tier} />
      {t.name}
    </a>
  );
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }} aria-label={`${ends.from.name} ${ends.word} ${ends.to.name}`}>
      {end(ends.from)}
      <span style={{ ...muted, fontSize: 13, paddingTop: 16 }}>{ends.word}</span>
      {end(ends.to)}
    </div>
  );
}

/** A source's uses (T-0753, T-0776): the links whose evidence here cites
 *  it and the proposals here that list it as their source. */
function CitedBy({ titles }: { titles: string[] }) {
  if (titles.length === 0) {
    return <div style={{ color: "var(--bad)", fontSize: 13 }}>Nothing in this batch uses this source, so approving it changes nothing anyone sees.</div>;
  }
  return (
    <div style={{ fontSize: 13 }}>
      <span style={muted}>Used by: </span>
      {titles.slice(0, 8).join(" · ")}
      {titles.length > 8 && <span style={muted}> and {titles.length - 8} more</span>}
    </div>
  );
}
