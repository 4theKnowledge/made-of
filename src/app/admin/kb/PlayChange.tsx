"use client";

/**
 * The change a play-affecting proposal makes, drawn in place (T-0695, KB
 * playbook 5.6): a link as `A —depends on→ B`, a recipe's parts before and
 * after with Combine's view (a one-part recipe is a promote), members added
 * and removed, a new item's fields, a status flip.
 */

import type { ItemName } from "@/lib/kb-proposals/describe";
import type { ProposalView } from "./data";

const muted: React.CSSProperties = { color: "var(--muted)" };
const mono: React.CSSProperties = { fontFamily: "var(--mono, monospace)", fontSize: 12 };
const gone: React.CSSProperties = { textDecoration: "line-through", color: "var(--muted)" };

const WORD: Record<string, string> = { f: "made from", w: "made with", n: "depends on", s: "comes from", e: "evolved from" };

export const PLAY_OPS = new Set([
  "link.add",
  "link.remove",
  "item.add",
  "item.publish",
  "item.archive",
  "recipe.add",
  "recipe.parts",
  "recipe.reorder",
  "theme.members",
]);

function Name({ id, items }: { id: string; items: Record<string, ItemName> }) {
  const i = items[id];
  if (!i) return <span style={mono}>{id.slice(0, 8)}</span>;
  return (
    <>
      <strong>{i.name}</strong>
      {i.status !== "live" && <span style={{ ...mono, ...muted }}> ({i.status === "new" ? "new" : i.status})</span>}
    </>
  );
}

type Part = { type: string; item: string };
const sigToPart = (sig: string): Part => {
  const [type, item] = sig.split(":");
  return { type, item };
};

function Parts({ parts, items, mark }: { parts: Part[]; items: Record<string, ItemName>; mark?: Map<string, "add" | "remove"> }) {
  return (
    <span>
      {parts.map((x, i) => {
        const m = mark?.get(x.item);
        return (
          <span
            key={`${x.type}:${x.item}`}
            title={m === "add" ? "added" : m === "remove" ? "removed" : undefined}
            style={m === "remove" ? gone : m === "add" ? { color: "var(--good)", textDecoration: "underline" } : undefined}
          >
            {i > 0 && " + "}
            <Name id={x.item} items={items} />
            <span style={{ ...mono, ...muted }}> {x.type}</span>
          </span>
        );
      })}
    </span>
  );
}

const combineView = (n: number) => (n === 1 ? "a promote (one ingredient)" : `${n} ingredients`);

function List({ label, ids, items, colour }: { label: string; ids: string[]; items: Record<string, ItemName>; colour: string }) {
  if (!ids.length) return null;
  return (
    <div>
      <span style={{ color: colour }}>{label} </span>
      {ids.map((id, i) => (
        <span key={id}>
          {i > 0 && ", "}
          <Name id={id} items={items} />
        </span>
      ))}
    </div>
  );
}

export function PlayChange({ p, items }: { p: ProposalView; items: Record<string, ItemName> }) {
  const v = p.payload;
  const e = p.expected;
  switch (p.op) {
    case "link.add":
      return (
        <div style={{ fontSize: 14 }}>
          {p.view.title} <span style={muted}>—{WORD[String(v.type)] ?? String(v.type)}→</span> <Name id={String(v.to)} items={items} />
          <div style={{ ...muted, fontSize: 13 }}>
            item-level {String(v.type)} link, {String(v.confidence)}
            {v.note ? ` · note: ${String(v.note)}` : ""}
          </div>
        </div>
      );
    case "link.remove":
      return (
        <div style={{ fontSize: 14 }}>
          <span style={gone}>
            <Name id={String(e.from)} items={items} /> —{WORD[String(e.type)] ?? String(e.type)}→ <Name id={String(e.to)} items={items} />
          </span>
          <div style={{ ...muted, fontSize: 13 }}>removed, with any evidence on it ({String(e.confidence)})</div>
        </div>
      );
    case "item.add":
      return (
        <table style={{ borderCollapse: "collapse", fontSize: 13 }}>
          <tbody>
            {(["name", "tier", "kind", "fact", "firstAppeared", "symbol", "tags"] as const)
              .filter((k) => v[k] != null && !(Array.isArray(v[k]) && !(v[k] as unknown[]).length))
              .map((k) => (
                <tr key={k}>
                  <td style={{ ...mono, ...muted, padding: "3px 10px 3px 0", verticalAlign: "top" }}>{k}</td>
                  <td style={{ padding: "3px 0" }}>{Array.isArray(v[k]) ? (v[k] as string[]).join(", ") : String(v[k])}</td>
                </tr>
              ))}
            <tr>
              <td style={{ ...mono, ...muted, padding: "3px 10px 3px 0" }}>status</td>
              <td>draft (publishing is its own proposal)</td>
            </tr>
          </tbody>
        </table>
      );
    case "item.publish":
    case "item.archive":
      return (
        <div style={{ fontSize: 14 }}>
          <span style={gone}>{String(e.status)}</span> → <strong>{p.op === "item.publish" ? "live" : "draft"}</strong>
          <div style={{ ...muted, fontSize: 13 }}>
            {p.op === "item.publish"
              ? "Enters the graph: item pages, Combine and the Daily link."
              : "Leaves the graph; its recipes, links and players' discoveries stay."}
          </div>
        </div>
      );
    case "recipe.add": {
      const parts = v.parts as Part[];
      return (
        <div style={{ fontSize: 14 }}>
          <span style={{ color: "var(--good)" }}>New recipe: </span>
          <Parts parts={parts} items={items} />
          {v.label ? <span style={muted}> · “{String(v.label)}”</span> : null}
          <div style={{ ...muted, fontSize: 13 }}>
            Combine: {combineView(parts.length)}. Recipes it has now: {(e.recipes as string[]).length}.
          </div>
        </div>
      );
    }
    case "recipe.parts": {
      const before = (e.parts as string[]).map(sigToPart);
      const add = (v.add as Part[]) ?? [];
      const remove = new Set((v.remove as string[]) ?? []);
      const mark = new Map<string, "add" | "remove">([...[...remove].map((id) => [id, "remove"] as const), ...add.map((x) => [x.item, "add"] as const)]);
      const after = [...before.filter((x) => !remove.has(x.item)), ...add];
      return (
        <div style={{ fontSize: 14, display: "flex", flexDirection: "column", gap: 4 }}>
          <div>
            <span style={muted}>Parts: </span>
            <Parts parts={[...before, ...add]} items={items} mark={mark} />
          </div>
          <div style={{ ...muted, fontSize: 13 }}>
            Combine: {combineView(before.length)} → {combineView(after.length)}
            {before.length === 1 && after.length > 1 ? " (a promote made a real recipe)" : ""}
          </div>
        </div>
      );
    }
    case "recipe.reorder": {
      const short = (ids: unknown) => (ids as string[]).map((id) => id.slice(0, 8)).join(" → ");
      return (
        <div style={{ ...mono }}>
          <div style={gone}>{short(e.order)}</div>
          <div>{short(v.order)}</div>
        </div>
      );
    }
    case "theme.members":
      return (
        <div style={{ fontSize: 14, display: "flex", flexDirection: "column", gap: 4 }}>
          <List label="Add:" ids={(v.add as string[]) ?? []} items={items} colour="var(--good)" />
          <List label="Remove:" ids={(v.remove as string[]) ?? []} items={items} colour="var(--bad)" />
          <div style={{ ...muted, fontSize: 13 }}>The theme&rsquo;s closure applies, as in the theme builder; the report shows the result.</div>
        </div>
      );
    default:
      return null;
  }
}
