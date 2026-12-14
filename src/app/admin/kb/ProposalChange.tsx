"use client";

/**
 * One proposal's change, drawn in place (T-0689, KB playbook 5.6): fields
 * as before and after, evidence with its sources as links, pictograms in
 * light and dark beside the current one.
 */

import { sanitisePictogram } from "@made-of/core/pictograms/sanitise";
import type { ItemName, SourceView } from "@/lib/kb-proposals/describe";
import type { ProposalView } from "./data";
import { PLAY_OPS, PlayChange } from "./PlayChange";

const mono: React.CSSProperties = { fontFamily: "var(--mono, monospace)", fontSize: 12 };
const muted: React.CSSProperties = { color: "var(--muted)" };
const LINK_WORD: Record<string, string> = { f: "made from", w: "made with", n: "depends on", s: "comes from", e: "evolved from" };

export const STATUS_COLOUR: Record<string, string> = {
  open: "var(--accent)",
  applied: "var(--good)",
  stale: "var(--warn)",
  failed: "var(--bad)",
  rejected: "var(--bad)",
  withdrawn: "var(--muted)",
};

export function Badge({ text, colour }: { text: string; colour: string }) {
  return (
    <span
      style={{
        ...mono,
        border: `1.5px solid ${colour}`,
        color: colour,
        borderRadius: 3,
        padding: "1px 6px",
        whiteSpace: "nowrap",
      }}
    >
      {text}
    </span>
  );
}

function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "(none)";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "(none)";
  return String(v);
}

const SWATCHES = [
  { label: "light", bg: "#F2F3EF", ink: "#111417" },
  { label: "dark", bg: "#121416", ink: "#ECEDE8" },
];

/** A pictogram tile, sanitised again before drawing (older stored markup
 *  may predate the sanitiser). */
export function Tile({ svg, tier }: { svg: string | null; tier: string }) {
  if (!svg) return <span style={{ ...muted, fontSize: 12 }}>(none: falls back)</span>;
  const safe = sanitisePictogram(svg);
  if (!safe.ok) return <span style={{ color: "var(--bad)", fontSize: 12 }}>(unsafe markup, not drawn)</span>;
  return (
    <span className="ic" style={{ "--fill": `var(--f${tier})`, width: 48, height: 48 } as React.CSSProperties}>
      <svg viewBox="0 0 32 32" aria-hidden="true" dangerouslySetInnerHTML={{ __html: safe.value }} />
    </span>
  );
}

function PictogramDiff({ p }: { p: ProposalView }) {
  const tier = p.view.tile?.tier ?? "N";
  const own = (p.expected.pictogram as string | null) ?? null;
  const fallback = p.view.tile?.fallback ?? null;
  const rows = [
    { label: own || !fallback ? "Now" : "Now (its kind's)", svg: own ?? fallback },
    { label: p.status === "applied" ? "Applied" : "Proposed", svg: (p.payload.pictogram as string | null) ?? null },
  ];
  return (
    <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
      {rows.map((r) => (
        <div key={r.label}>
          <div style={{ ...muted, fontSize: 12, marginBottom: 4 }}>{r.label}</div>
          <div style={{ display: "flex", gap: 6 }}>
            {SWATCHES.map((s) => (
              <div
                key={s.label}
                title={s.label}
                style={{
                  background: s.bg,
                  border: `1px solid ${s.ink}`,
                  borderRadius: 3,
                  padding: 10,
                  display: "grid",
                  placeItems: "center",
                  minWidth: 70,
                  minHeight: 70,
                  color: s.ink,
                }}
              >
                <Tile svg={r.svg} tier={tier} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function SourceList({ codes, sources }: { codes: string[]; sources: Record<string, SourceView> }) {
  return (
    <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
      {codes.map((c) => {
        const s = sources[c];
        return (
          <li key={c} style={{ fontSize: 13 }}>
            {s?.url ? (
              <a href={s.url} target="_blank" rel="noreferrer noopener">
                {s.title}
              </a>
            ) : (
              <span>{s?.title ?? c}</span>
            )}
            <span style={muted}>
              {" "}
              · {c}
              {s?.year != null ? ` · ${s.year}` : ""}
              {s?.kind ? ` · ${s.kind}` : ""}
            </span>
            {s?.proposed && <> {" "}<Badge text="new in this batch" colour="var(--accent)" /></>}
          </li>
        );
      })}
    </ul>
  );
}

function FieldDiff({ p, sources }: { p: ProposalView; sources: Record<string, SourceView> }) {
  const keys = Object.keys(p.payload);
  return (
    <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
      <tbody>
        {keys.map((k) => (
          <tr key={k}>
            <td style={{ ...mono, ...muted, padding: "4px 10px 4px 0", verticalAlign: "top", width: 110 }}>{k}</td>
            <td style={{ padding: "4px 0", verticalAlign: "top" }}>
              {k === "sources" ? (
                <>
                  <div style={muted}>Before:</div>
                  <SourceList codes={(p.expected.sources as string[]) ?? []} sources={sources} />
                  <div style={{ ...muted, marginTop: 6 }}>After:</div>
                  <SourceList codes={(p.payload.sources as string[]) ?? []} sources={sources} />
                </>
              ) : (
                <>
                  <div style={{ textDecoration: "line-through", color: "var(--muted)" }}>{show(p.expected[k])}</div>
                  <div>{show(p.payload[k])}</div>
                </>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ProposalChange({
  p,
  sources,
  items = {},
}: {
  p: ProposalView;
  sources: Record<string, SourceView>;
  items?: Record<string, ItemName>;
}) {
  if (p.op.endsWith(".pictogram")) return <PictogramDiff p={p} />;
  if (PLAY_OPS.has(p.op)) return <PlayChange p={p} items={items} />;
  if (p.op === "evidence.add" || p.op === "evidence.part") {
    const part = typeof p.payload.part === "string" ? p.payload.part : null;
    return (
      <div style={{ fontSize: 14 }}>
        {part && (
          // U12 (T-0774): the link is named by its ends; it may be added
          // earlier in the batch.
          <div style={{ ...muted, fontSize: 13, marginBottom: 4 }}>
            On the link {LINK_WORD[String(p.payload.linkType)] ?? String(p.payload.linkType)} {items[part]?.name ?? part}
            {typeof p.payload.recipe === "string" ? ` (recipe “${p.payload.recipe || "unlabelled"}”)` : ""}
          </div>
        )}
        <div>
          <Badge text={String(p.payload.stance)} colour={p.payload.stance === "supports" ? "var(--good)" : "var(--bad)"} />{" "}
          <span style={{ ...mono, ...muted }}>{String(p.payload.type)}</span>
        </div>
        <p style={{ margin: "6px 0" }}>{String(p.payload.summary)}</p>
        <SourceList codes={(p.payload.sources as string[]) ?? []} sources={sources} />
      </div>
    );
  }
  if (p.op === "source.add") {
    const s = p.payload;
    return (
      <div style={{ fontSize: 14 }}>
        <div>
          {typeof s.url === "string" ? (
            <a href={s.url} target="_blank" rel="noreferrer noopener">
              {String(s.title)}
            </a>
          ) : (
            String(s.title)
          )}
        </div>
        <div style={{ ...muted, fontSize: 13 }}>
          {[s.code, s.kind, s.authors, s.year, s.published].filter((x) => x != null && x !== "").join(" · ")}
        </div>
      </div>
    );
  }
  return <FieldDiff p={p} sources={sources} />;
}
