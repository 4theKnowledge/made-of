import { AccessibilityInfo } from 'react-native';
import { useSyncExternalStore } from 'react';

/**
 * App-wide alert toasts (T-0593, C70): a failed action, a failed refresh,
 * a load error inside something that still has content to show. One toast
 * at a time (a new one replaces the last), drawn by the one host in the root
 * layout (components/toast.tsx) or, while a sheet is open, by that sheet's
 * own host (a native sheet covers the root view). Combine keeps its own
 * controller for now (C62); it draws the same look.
 *
 * A toast hides itself after `TOAST_MS`, unless it carries an action (a
 * "Try again") or is `sticky` (one that asks for a pull to retry): those stay
 * until tapped, swiped away, acted on or dismissed by the code that raised
 * them. VoiceOver and TalkBack hear each one.
 */
export const TOAST_MS = 6000;

export interface ToastAction {
  label: string;
  onPress: () => void;
}
export interface ToastData {
  id: number;
  text: string;
  action?: ToastAction;
}
interface ToastOptions {
  action?: ToastAction;
  /** Stay until dismissed (a "Pull down to try again"). */
  sticky?: boolean;
  /** Override the auto-hide delay. */
  ms?: number;
}

let current: ToastData | null = null;
let seq = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
/** Where the focused screen's header ends (its height from the top of the
 *  app area), or null on a screen with no header. Set by `ToastAnchor`. */
let anchor: number | null = null;
/** Mounted hosts, newest last: only the newest draws. */
let hosts: number[] = [];
let hostSeq = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

function show(text: string, opts: ToastOptions = {}): number {
  if (timer) clearTimeout(timer);
  timer = null;
  const id = ++seq;
  current = { id, text, action: opts.action };
  emit();
  AccessibilityInfo.announceForAccessibility(text);
  // An action toast stays until acted on, unless it names its own time (an Undo, T-0759).
  if (!opts.sticky && (!opts.action || opts.ms)) timer = setTimeout(() => dismiss(id), opts.ms ?? TOAST_MS);
  return id;
}

/** Hide the toast `id` (if it's still the one showing), or whatever shows. */
function dismiss(id?: number | null) {
  if (id === null || !current || (id !== undefined && current.id !== id)) return;
  if (timer) clearTimeout(timer);
  timer = null;
  current = null;
  emit();
}

export const toast = {
  /** A failure: "Couldn't reach Made Of…", "Couldn't save that." */
  error: show,
  /** A notice that isn't a failure ("Copied. Paste it anywhere."). Same look. */
  show,
  dismiss,
};

export function useToast(): ToastData | null {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

let anchorOwner: object | null = null;
/** The focused screen claims the anchor; its blur releases it only if no
 *  other screen has claimed it since (focus and blur can come in either order). */
export function claimToastAnchor(owner: object, h: number | null) {
  anchorOwner = owner;
  if (anchor === h) return;
  anchor = h;
  emit();
}
export function releaseToastAnchor(owner: object) {
  if (anchorOwner !== owner) return;
  anchorOwner = null;
  if (anchor === null) return;
  anchor = null;
  emit();
}
export function useToastAnchor(): number | null {
  return useSyncExternalStore(subscribe, () => anchor, () => anchor);
}

/** A new host's id (taken once, when the host is created). */
export function newToastHostId(): number {
  return ++hostSeq;
}
/** Register a host while it's mounted; returns the unregister function. */
export function registerToastHost(id: number): () => void {
  hosts = [...hosts, id];
  emit();
  return () => {
    hosts = hosts.filter((h) => h !== id);
    emit();
  };
}
export function useTopToastHost(): number | undefined {
  return useSyncExternalStore(subscribe, () => hosts[hosts.length - 1], () => hosts[hosts.length - 1]);
}
