/**
 * Fingerprints of engine state (T-0499's fixture hashes; T-0645 shares
 * them so the app and the server can check they agree on a run's state
 * after a batch of moves). Pure and platform-free: no node:crypto.
 */

import type { GameState } from "./engine";

/** JSON with object keys sorted, so key order never changes a hash.
 *  `undefined` object fields are dropped, as JSON.stringify does. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => (v === undefined ? "null" : canonicalJson(v))).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

/** 64-bit fingerprint as 16 hex chars: two FNV-1a 32-bit passes with
 *  different offsets. Not cryptographic; it only has to notice change. */
export function fingerprint(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193 ^ 0x2f) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/** A run state's fingerprint, the same on every platform and key order. */
export function runStateHash(state: GameState): string {
  return fingerprint(canonicalJson(state));
}
