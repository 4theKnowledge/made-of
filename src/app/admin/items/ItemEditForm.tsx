"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { Item, ItemKind, ItemStatus, Tier } from "@/db/schema";
import { TIER } from "@made-of/core/taxonomy";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { pushResponseError, useAdminToast } from "../_toast";

const KINDS: ItemKind[] = [
  "cosmic", "element", "mineral", "living", "substance", "food",
  "energy", "part", "object", "tool", "place", "information",
];
const STATUSES: ItemStatus[] = ["draft", "review", "live"];

/** A sub-kind the picker offers: one of `parent`'s (T-0813). */
export interface SubkindOption {
  code: string;
  label: string;
  parent: string;
}

export function ItemEditForm({ item, subkinds }: { item: Item; subkinds: SubkindOption[] }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const { push: toast } = useAdminToast();

  const [name, setName] = useState(item.name);
  const [tier, setTier] = useState<Tier>(item.tier);
  const [kind, setKind] = useState<ItemKind>(item.kind);
  const [subkind, setSubkind] = useState(item.subkind ?? "");
  const subkindOptions = subkinds.filter((k) => k.parent === kind);
  const [firstAppeared, setFirstAppeared] = useState(item.firstAppeared ?? "");
  const [symbol, setSymbol] = useState(item.symbol ?? "");
  const [fact, setFact] = useState(item.fact);
  const [tagsText, setTagsText] = useState(item.tags.join(", "));
  const [status, setStatus] = useState<ItemStatus>(item.status);
  const [isCanary, setIsCanary] = useState(item.isCanary);
  const [isCombineExcluded, setIsCombineExcluded] = useState(item.isCombineExcluded);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/items/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          tier,
          kind,
          subkind: subkind || null,
          firstAppeared: firstAppeared || null,
          symbol: symbol || null,
          fact,
          tags: tagsText.split(",").map((t) => t.trim()).filter(Boolean),
          status,
          isCanary,
          isCombineExcluded,
        }),
      });
      if (!res.ok) {
        await pushResponseError(toast, res, "Save failed");
        return;
      }
      setMsg("Saved.");
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function onPublish() {
    setPublishing(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/items/${encodeURIComponent(item.id)}/publish`, { method: "POST" });
      if (!res.ok) {
        await pushResponseError(toast, res, "Publish failed");
        return;
      }
      setStatus("live");
      setMsg("Published. Snapshot reloaded.");
      router.refresh();
    } finally {
      setPublishing(false);
    }
  }

  async function onUnpublish() {
    setPublishing(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/items/${encodeURIComponent(item.id)}/unpublish`, { method: "POST" });
      if (!res.ok) {
        await pushResponseError(toast, res, "Unpublish failed");
        return;
      }
      setStatus("draft");
      setMsg("Unpublished.");
      router.refresh();
    } finally {
      setPublishing(false);
    }
  }

  async function onDelete() {
    setConfirmOpen(false);
    setDeleting(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/items/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      if (!res.ok) {
        await pushResponseError(toast, res, "Delete failed");
        return;
      }
      window.location.href = "/admin/items";
    } finally {
      setDeleting(false);
    }
  }

  return (
    <form onSubmit={onSave}>
      <div style={{ display: "grid", gridTemplateColumns: "140px minmax(0, 1fr)", gap: "10px 16px", alignItems: "center" }}>
        <label>Name</label>
        <input value={name} onChange={(e) => setName(e.target.value)} style={inputStyle} />

        <label>Tier</label>
        <select value={tier} onChange={(e) => setTier(e.target.value as Tier)} style={inputStyle}>
          {Object.entries(TIER).map(([k, v]) => (
            <option key={k} value={k}>{v.name}</option>
          ))}
        </select>

        <label>Kind</label>
        <select
          value={kind}
          onChange={(e) => {
            const next = e.target.value as ItemKind;
            setKind(next);
            // A sub-kind belongs to one kind: changing the kind clears it.
            if (!subkinds.some((k) => k.code === subkind && k.parent === next)) setSubkind("");
          }}
          style={inputStyle}
        >
          {KINDS.map((k) => (
            <option key={k} value={k}>{k}</option>
          ))}
        </select>

        <label>Sub-kind</label>
        <select
          value={subkind}
          onChange={(e) => setSubkind(e.target.value)}
          disabled={subkindOptions.length === 0}
          style={inputStyle}
        >
          <option value="">{subkindOptions.length ? "— none —" : `— ${kind} has none —`}</option>
          {subkindOptions.map((k) => (
            <option key={k.code} value={k.code}>{k.label}</option>
          ))}
        </select>

        <label>First appeared</label>
        <input
          value={firstAppeared}
          onChange={(e) => setFirstAppeared(e.target.value)}
          placeholder="13.8bya · 385mya · 10ka · 1994 · -3500"
          style={inputStyle}
        />

        <label>Symbol</label>
        <input value={symbol} onChange={(e) => setSymbol(e.target.value)} style={inputStyle} />

        <label>Fact</label>
        <textarea value={fact} onChange={(e) => setFact(e.target.value)} rows={3} style={{ ...inputStyle, fontFamily: "inherit" }} />

        <label>Tags</label>
        <input value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="comma, separated" style={inputStyle} />

        <label>Status</label>
        <select value={status} onChange={(e) => setStatus(e.target.value as ItemStatus)} style={inputStyle}>
          {STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>

        <label>Canary</label>
        <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <input type="checkbox" checked={isCanary} onChange={(e) => setIsCanary(e.target.checked)} />
          <span style={{ color: "var(--muted)", fontSize: 13 }}>Flag this item as a canary (not public).</span>
        </label>

        <label>Exclude from Combine</label>
        <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <input
            type="checkbox"
            checked={isCombineExcluded}
            onChange={(e) => setIsCombineExcluded(e.target.checked)}
          />
          <span style={{ color: "var(--muted)", fontSize: 13 }}>
            Never deal or make in Combine, regardless of theme membership.
          </span>
        </label>
      </div>

      <div style={{ display: "flex", gap: 10, marginTop: 20, flexWrap: "wrap" }}>
        <button type="submit" disabled={saving} className="btn primary">
          {saving ? "Saving…" : "Save"}
        </button>
        {status === "live" ? (
          <button type="button" onClick={onUnpublish} disabled={publishing} className="btn">
            {publishing ? "…" : "Unpublish"}
          </button>
        ) : (
          <button type="button" onClick={onPublish} disabled={publishing} className="btn">
            {publishing ? "…" : "Publish"}
          </button>
        )}
        <button
          type="button"
          onClick={() => setConfirmOpen(true)}
          disabled={deleting}
          className="btn"
          style={{ marginLeft: "auto", borderColor: "var(--bad, #a62828)", color: "var(--bad, #a62828)" }}
        >
          {deleting ? "…" : "Delete"}
        </button>
      </div>
      {msg && <p style={{ color: "var(--good, #2a7a2a)", marginTop: 10 }}>{msg}</p>}
      <ConfirmDialog
        open={confirmOpen}
        title={`Delete "${item.name}"?`}
        body="This is irreversible."
        confirmLabel="Delete"
        destructive
        onConfirm={onDelete}
        onDismiss={() => setConfirmOpen(false)}
      />
    </form>
  );
}

const inputStyle: React.CSSProperties = {
  padding: "6px 10px",
  border: "1px solid var(--line)",
  borderRadius: 4,
  fontFamily: "inherit",
  fontSize: 14,
  width: "100%",
  boxSizing: "border-box",
  minWidth: 0,
};
