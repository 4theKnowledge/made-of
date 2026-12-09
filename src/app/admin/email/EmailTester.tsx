"use client";

import { useCallback, useEffect, useState } from "react";

type Kind = { kind: string; label: string };
type Preview = { subject: string; html: string; text: string };

const label: React.CSSProperties = { display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 };
/** Parse a JSON reply, tolerating the HTML error pages Cloudflare or the
 *  platform can put in front of the route (T-0467). */
async function readJson<T>(res: Response): Promise<T & { message?: string; error?: string }> {
  const raw = await res.text();
  try {
    return JSON.parse(raw) as T & { message?: string; error?: string };
  } catch {
    return { error: `Server returned ${res.status} ${res.statusText}`.trim() } as T & { error: string };
  }
}

const input: React.CSSProperties = {
  width: "100%",
  maxWidth: 360,
  padding: "8px 10px",
  font: "inherit",
  border: "2px solid var(--ink)",
  background: "var(--surface, #fff)",
  color: "var(--ink)",
};

export function EmailTester({
  kinds,
  ownEmail,
  configured,
}: {
  kinds: Kind[];
  ownEmail: string;
  configured: { apiKey: boolean; fromDaily: boolean };
}) {
  const [kind, setKind] = useState(kinds[0]?.kind ?? "");
  const [to, setTo] = useState(ownEmail);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [showText, setShowText] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  const loadPreview = useCallback(async (k: string) => {
    setPreview(null);
    setPreviewError(null);
    try {
      const res = await fetch(`/api/admin/email-test?kind=${encodeURIComponent(k)}`, { cache: "no-store" });
      const j = await readJson<Preview>(res);
      if (!res.ok) throw new Error(j.message ?? j.error ?? `request_failed_${res.status}`);
      setPreview(j);
    } catch (e) {
      setPreviewError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    if (kind) void loadPreview(kind);
  }, [kind, loadPreview]);

  const send = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/email-test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, to }),
      });
      const j = await readJson<{ ok?: boolean; status?: string }>(res);
      if (!res.ok || !j.ok) throw new Error(j.message ?? j.error ?? `request_failed_${res.status}`);
      setMsg({
        ok: true,
        text:
          j.status === "logged"
            ? "No RESEND_API_KEY here, so the email was written to the server log instead of sent."
            : `Sent to ${to}.`,
      });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const warnings: string[] = [];
  if (!configured.apiKey) warnings.push("RESEND_API_KEY isn't set: sends are logged on the server, not delivered.");
  if (configured.apiKey && kind === "daily_reminder" && !configured.fromDaily)
    warnings.push("RESEND_FROM_DAILY isn't set: daily reminder sends will fail.");

  return (
    <div>
      <div role="radiogroup" aria-label="Email" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
        {kinds.map((k) => (
          <button
            key={k.kind}
            type="button"
            role="radio"
            aria-checked={kind === k.kind}
            className={`btn${kind === k.kind ? " primary" : ""}`}
            onClick={() => {
              setKind(k.kind);
              setMsg(null);
            }}
          >
            {k.label}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        style={{ marginBottom: 16 }}
      >
        <label htmlFor="email-test-to" style={label}>
          Send a test to
        </label>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            id="email-test-to"
            type="email"
            required
            value={to}
            onChange={(e) => setTo(e.target.value)}
            style={input}
            autoComplete="email"
          />
          <button type="submit" className="btn" disabled={busy || !to || !!previewError}>
            {busy ? "Sending…" : "Send test"}
          </button>
        </div>
        {warnings.map((w) => (
          <p key={w} style={{ fontSize: 12, color: "var(--warn, #a66400)", margin: "8px 0 0" }}>
            {w}
          </p>
        ))}
        {msg && (
          <p role="status" style={{ fontSize: 13, margin: "8px 0 0", color: msg.ok ? "var(--good, #2a7a2a)" : "#f85149" }}>
            {msg.text}
          </p>
        )}
      </form>

      {previewError ? (
        <p style={{ fontSize: 13, color: "var(--warn, #a66400)" }}>Can&apos;t build this email right now: {previewError}</p>
      ) : !preview ? (
        <p style={{ fontSize: 13, color: "var(--muted)" }}>Loading preview…</p>
      ) : (
        <div>
          <p style={{ fontSize: 13, margin: "0 0 8px" }}>
            <span style={{ color: "var(--muted)" }}>Subject:</span> <b>{preview.subject}</b>
          </p>
          <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
            <button type="button" className={`btn${!showText ? " primary" : ""}`} onClick={() => setShowText(false)}>
              HTML
            </button>
            <button type="button" className={`btn${showText ? " primary" : ""}`} onClick={() => setShowText(true)}>
              Plain text
            </button>
          </div>
          {showText ? (
            <pre
              style={{
                whiteSpace: "pre-wrap",
                fontSize: 13,
                border: "2px solid var(--ink)",
                padding: 16,
                margin: 0,
                background: "var(--surface, #fff)",
              }}
            >
              {preview.text}
            </pre>
          ) : (
            <iframe
              title="Email preview"
              srcDoc={preview.html}
              sandbox=""
              style={{ width: "100%", height: 900, border: "2px solid var(--ink)", background: "#fff" }}
            />
          )}
        </div>
      )}
    </div>
  );
}
