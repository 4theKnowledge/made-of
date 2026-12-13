"use client";

/**
 * The Tokens tab of /admin/kb (T-0690, KB playbook 4.4): mint a token for
 * the KB MCP in production, see who holds which and when each was last
 * used, revoke one. The secret is shown once, here, right after minting:
 * it goes into `just kb-mcp-login` at a hidden prompt, never into chat or
 * a config file.
 */

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { z } from "zod";
import type { KbToken } from "@made-of/contract/admin-kb";
import { useAdminToast } from "../_toast";

type Token = z.infer<typeof KbToken>;

const SCOPES = [
  { key: "kb:read", label: "Read", hint: "search items, sources, themes; read batches and impact reports" },
  { key: "kb:audit", label: "Audit", hint: "run the knowledge-base audits" },
  { key: "kb:propose", label: "Propose", hint: "file, revise and withdraw proposals (never approve)" },
] as const;

const muted: React.CSSProperties = { color: "var(--muted)" };
const mono: React.CSSProperties = { fontFamily: "var(--mono, monospace)", fontSize: 12 };
const cell: React.CSSProperties = { padding: "8px 12px", borderBottom: "1px solid var(--line)", verticalAlign: "top" };
const STATE_COLOUR: Record<Token["state"], string> = { active: "var(--good)", revoked: "var(--bad)", expired: "var(--muted)" };

/** A fixed format, so the server render and the browser agree (no locale or time zone). */
const when = (iso: string | null) => (iso ? `${iso.slice(0, 16).replace("T", " ")} UTC` : "never");

export function Tokens({ initial }: { initial: Token[] }) {
  const router = useRouter();
  const toast = useAdminToast();
  const [label, setLabel] = useState("");
  const [scopes, setScopes] = useState<string[]>(["kb:read", "kb:audit"]);
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<{ label: string; value: string } | null>(null);

  async function mint(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/admin/kb/tokens", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label: label.trim(), scopes, days }),
      });
      const json = (await res.json().catch(() => null)) as { secret?: string; message?: string; error?: string } | null;
      if (!res.ok || !json?.secret) return toast.push(json?.message ?? json?.error ?? `Failed (${res.status})`, "error");
      setSecret({ label: label.trim(), value: json.secret });
      setLabel("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function revoke(t: Token) {
    if (!window.confirm(`Revoke “${t.label}”? The MCP using it stops working at once.`)) return;
    const res = await fetch(`/api/admin/kb/tokens/${t.id}/revoke`, { method: "POST" });
    if (!res.ok) return toast.push(`Failed (${res.status})`, "error");
    toast.push(`Revoked “${t.label}”`, "info");
    router.refresh();
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {secret && (
        <section className="feat" role="status" style={{ borderColor: "var(--good)" }}>
          <strong>Token “{secret.label}”: copy it now, it is not shown again.</strong>
          <code style={{ ...mono, display: "block", padding: "8px 10px", border: "1px solid var(--line)", wordBreak: "break-all", userSelect: "all" }}>
            {secret.value}
          </code>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button
              type="button"
              className="btn"
              onClick={() => navigator.clipboard.writeText(secret.value).then(() => toast.push("Copied", "info"))}
            >
              Copy
            </button>
            <button type="button" className="btn" onClick={() => setSecret(null)}>
              Done
            </button>
          </div>
          <p style={{ fontSize: 13, margin: 0 }}>
            In a terminal in the repo, run <code style={mono}>just kb-mcp-login</code> and paste it at the hidden prompt. Never
            paste it into a chat or a config file. Then restart Claude Code and use the <code style={mono}>made-of-kb-prod</code>{" "}
            server.
          </p>
        </section>
      )}

      <form className="feat" onSubmit={mint} style={{ gap: 10 }}>
        <strong>New token for the KB MCP</strong>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          Label (which machine or agent holds it)
          <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} required placeholder="desktop Claude Code" />
        </label>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          <legend style={{ marginBottom: 4 }}>Scopes</legend>
          {SCOPES.map((s) => (
            <label key={s.key} style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
              <input
                type="checkbox"
                checked={scopes.includes(s.key)}
                onChange={(e) => setScopes((cur) => (e.target.checked ? [...cur, s.key] : cur.filter((x) => x !== s.key)))}
              />
              <span>
                {s.label} <span style={muted}>· {s.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
          Expires after
          <input type="number" min={1} max={30} value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 70 }} />
          days (at most 30)
        </label>
        <div>
          <button type="submit" className="btn primary" disabled={busy || !label.trim() || !scopes.length || days < 1 || days > 30}>
            {busy ? "Creating…" : "Create token"}
          </button>
        </div>
        <p style={{ ...muted, fontSize: 12, margin: 0 }}>
          A token acts as you, only on the routes its scopes allow. No token can approve, reject or revert a proposal, or
          reach any other admin page: approving stays here, signed in.
        </p>
      </form>

      <section className="feat" style={{ padding: 0, overflowX: "auto" }}>
        {initial.length === 0 ? (
          <p style={{ ...muted, padding: 24, textAlign: "center", margin: 0 }}>No tokens yet.</p>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", ...muted, fontSize: 12 }}>
                <th style={cell}>Token</th>
                <th style={cell}>Scopes</th>
                <th style={cell}>Expires</th>
                <th style={cell}>Last used</th>
                <th style={cell} />
              </tr>
            </thead>
            <tbody>
              {initial.map((t) => (
                <tr key={t.id}>
                  <td style={cell}>
                    <strong>{t.label}</strong>
                    <div style={muted}>
                      {t.owner ?? "deleted account"} · {t.createdAt.slice(0, 10)} ·{" "}
                      <span style={{ color: STATE_COLOUR[t.state] }}>{t.state}</span>
                    </div>
                  </td>
                  <td style={{ ...cell, ...mono }}>{t.scopes.join(" ")}</td>
                  <td style={{ ...cell, whiteSpace: "nowrap" }}>{t.state === "revoked" ? `revoked ${when(t.revokedAt)}` : when(t.expiresAt)}</td>
                  <td style={cell}>
                    {when(t.lastUsedAt)}
                    {t.lastUsedIp && <div style={{ ...muted, ...mono }}>{t.lastUsedIp}</div>}
                  </td>
                  <td style={cell}>
                    {t.state === "active" && (
                      <button type="button" className="btn" onClick={() => revoke(t)}>
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
