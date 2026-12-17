import { useSyncExternalStore } from 'react';

import { deviceStore } from '@/lib/device-store';

/**
 * Device-local settings: saved on this device only, never synced to the
 * account (runbook Phase 4, T-0525). Add a key with its default here and
 * older saved blobs pick the default up on read.
 */
export interface Settings {
  /** Haptic feedback in games (on by default; iOS also honours the system switch). */
  haptics: boolean;
  /** Game sounds (on by default): the master switch over music and effects. */
  sound: boolean;
  /** Combine's music track (the web's Sound menu; 'off' for none). Checked in screens/combine/sound.ts. */
  music: string;
  /** Combine's sound-effects pack ('off' for none). Checked in screens/combine/sound.ts. */
  sfxPack: string;
  /** Combine's tile look (T-0797; packages/core combine/looks.ts, 'classic' by default). */
  tileLook: string;
  /** The first-launch welcome cards were finished or skipped (D15). */
  welcomeSeen: boolean;
  /** The minimised now-playing chip's side, where the player dragged it (T-0814): 'left' or 'right'. */
  nowPlayingSide: string;
  /** …and how far above its bottom spot, in points (0: the bottom corner). */
  nowPlayingLift: number;
  /** Forge (T-0818; was Recipe match): how many levels are cleared, which unlocks the next. */
  matchCleared: number;
  /** …and the best stars per level, one digit each ("3201", T-0821). */
  matchStars: string;
}

export const DEFAULT_SETTINGS: Settings = {
  haptics: true,
  sound: true,
  music: 'piano',
  sfxPack: 'classic',
  tileLook: 'classic',
  welcomeSeen: false,
  nowPlayingSide: 'right',
  nowPlayingLift: 0,
  matchCleared: 0,
  matchStars: '',
};

const KEY = 'made-of.settings.v1';

function read(): Settings {
  const raw = deviceStore.get(KEY);
  if (!raw) return DEFAULT_SETTINGS;
  try {
    const saved = JSON.parse(raw) as Partial<Settings>;
    const out = { ...DEFAULT_SETTINGS };
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
      if (typeof saved[k] === typeof DEFAULT_SETTINGS[k]) out[k] = saved[k] as never;
    }
    return out;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

let current: Settings | null = null;
const listeners = new Set<() => void>();

/** The current settings, read synchronously (safe outside React, e.g. in `haptic()`). */
export function getSettings(): Settings {
  current ??= read();
  return current;
}

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  const prev = getSettings();
  if (prev[key] === value) return;
  current = { ...prev, [key]: value };
  deviceStore.set(KEY, JSON.stringify(current));
  for (const l of listeners) l();
}

/** Re-read the saved settings from the device (pull-to-refresh), notifying if they changed. */
export function reloadSettings(): void {
  const next = read();
  const prev = getSettings();
  if ((Object.keys(next) as (keyof Settings)[]).every((k) => next[k] === prev[k])) return;
  current = next;
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * What a server render sees (web only; native never hydrates): defaults,
 * but with the welcome treated as seen so the cards never ship in HTML and
 * flash for returning visitors. The client snapshot takes over after hydration.
 */
const SERVER_SNAPSHOT: Settings = { ...DEFAULT_SETTINGS, welcomeSeen: true };

/** All settings, re-rendering when any changes. */
export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings, () => SERVER_SNAPSHOT);
}

/** One setting and its setter, e.g. `const [haptics, setHaptics] = useSetting('haptics')`. */
export function useSetting<K extends keyof Settings>(key: K): [Settings[K], (value: Settings[K]) => void] {
  const value = useSettings()[key];
  return [value, (v) => setSetting(key, v)];
}
