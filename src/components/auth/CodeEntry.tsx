"use client";

import { SIGN_IN_CODE_LENGTH, SIGN_IN_CODE_TTL_SEC } from "@made-of/contract/sign-in";
import { useEffect, useState } from "react";
import { authClient } from "@/lib/auth-client";

/** Seconds before "Send a new code" comes back after a send. */
export const RESEND_AFTER_SEC = 30;

/** POST /api/sign-in/request for a code: null on success, else the message to show. */
export async function requestSignInCode(email: string, invite?: string): Promise<string | null> {
  try {
    const res = await fetch("/api/sign-in/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, method: "code", ...(invite ? { invite } : {}) }),
    });
    if (res.ok) return null;
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return body.error ?? "Something went wrong. Try again.";
  } catch {
    return "Couldn’t reach Made Of. Check your connection and try again.";
  }
}

const inputStyle: React.CSSProperties = {
  padding: "10px 12px",
  borderRadius: 6,
  border: "1px solid var(--line)",
  background: "var(--bg)",
  color: "var(--ink)",
  font: "inherit",
};

/**
 * The 6-digit code step (T-0577): the code field (autofilled from Mail on
 * iOS: `autocomplete="one-time-code"`), sign in once it's whole, and "Send
 * a new code" after a short countdown. Shared by /sign-in and the account
 * page's email verification.
 */
export function CodeEntry({
  email,
  onSignedIn,
  onResend,
  onChangeEmail,
}: {
  email: string;
  onSignedIn: () => void;
  /** Ask for a new code; null on success, else the message to show. */
  onResend: () => Promise<string | null>;
  onChangeEmail?: () => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(RESEND_AFTER_SEC);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function verify(otp: string) {
    setBusy(true);
    setError(null);
    const { error: err } = await authClient.signIn.emailOtp({ email, otp });
    setBusy(false);
    if (err) {
      setCode("");
      setError(err.status === 429 ? "Too many tries. Wait a minute, then send a new code." : "That code didn’t work. Check it, or send a new one.");
      return;
    }
    onSignedIn();
  }

  async function resend() {
    setError(null);
    setBusy(true);
    const err = await onResend();
    setBusy(false);
    if (err) setError(err);
    else setWait(RESEND_AFTER_SEC);
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (code.length === SIGN_IN_CODE_LENGTH) void verify(code);
      }}
      style={{ display: "flex", flexDirection: "column", gap: 12 }}
    >
      <p style={{ margin: 0 }}>
        We sent a {SIGN_IN_CODE_LENGTH}-digit code to <b>{email}</b>. It works for {SIGN_IN_CODE_TTL_SEC / 60} minutes.
      </p>
      <label htmlFor="code" style={{ fontSize: 13, color: "var(--muted)" }}>
        Code
      </label>
      <input
        id="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={SIGN_IN_CODE_LENGTH}
        value={code}
        autoFocus
        disabled={busy}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "").slice(0, SIGN_IN_CODE_LENGTH);
          setCode(digits);
          if (digits.length === SIGN_IN_CODE_LENGTH && !busy) void verify(digits);
        }}
        placeholder={"0".repeat(SIGN_IN_CODE_LENGTH)}
        style={{
          ...inputStyle,
          fontFamily: "var(--mono, ui-monospace, monospace)",
          fontSize: 24,
          letterSpacing: "0.3em",
          maxWidth: 220,
        }}
      />
      {error && <p style={{ color: "var(--bad)", fontSize: 13, margin: 0 }}>{error}</p>}
      <button type="submit" className="btn" disabled={busy || code.length !== SIGN_IN_CODE_LENGTH} style={{ alignSelf: "flex-start" }}>
        {busy ? "Checking…" : "Sign in"}
      </button>
      <p style={{ color: "var(--muted)", fontSize: 13, margin: 0 }}>
        Didn&rsquo;t arrive? Check spam, or{" "}
        {wait > 0 ? (
          <span>send a new code in 0:{String(wait).padStart(2, "0")}</span>
        ) : (
          <button type="button" onClick={resend} disabled={busy} style={linkButton}>
            send a new code
          </button>
        )}
        {onChangeEmail && (
          <>
            {" "}
            or{" "}
            <button type="button" onClick={onChangeEmail} style={linkButton}>
              use a different email
            </button>
          </>
        )}
        .
      </p>
    </form>
  );
}

const linkButton: React.CSSProperties = {
  background: "none",
  border: 0,
  color: "inherit",
  textDecoration: "underline",
  cursor: "pointer",
  padding: 0,
  font: "inherit",
};
