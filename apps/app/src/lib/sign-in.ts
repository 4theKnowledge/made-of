import { useSyncExternalStore } from 'react';

/**
 * Opening the sign-in sheet from anywhere (T-0577): Account's Sign in, and
 * the prompts where the website asks a guest to sign in (the Link result's
 * rank row, the account pages, recipe suggestions; Combine's prompts can
 * call it too). The one sheet lives in the root layout
 * (components/sign-in-sheet.tsx).
 */
/** `seq` counts openings, so each one starts the sheet afresh. */
type State = { open: boolean; reason: string | null; seq: number };

let state: State = { open: false, reason: null, seq: 0 };
const listeners = new Set<() => void>();

function set(next: State) {
  state = next;
  for (const l of listeners) l();
}

/** Show the sign-in sheet. `reason` is the line under its heading (why it helps here). */
export function openSignIn(reason?: string) {
  set({ open: true, reason: reason ?? null, seq: state.seq + 1 });
}

let lastRequired = 0;

/**
 * The server refused a request because this device isn't signed in (the
 * private beta's stealth gate, T-0595). Opens the sheet once, not once per
 * refused request; screens reload by themselves after sign-in (useAuthEpoch).
 */
export function signInRequired() {
  const now = Date.now();
  if (state.open || now - lastRequired < 15_000) return;
  lastRequired = now;
  openSignIn('Made Of is in private beta. Sign in with your email to play.');
}

export function closeSignIn() {
  set({ ...state, open: false });
}

export function useSignInSheet(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}
