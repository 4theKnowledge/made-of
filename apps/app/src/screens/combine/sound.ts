import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { getSettings, type Settings } from '@/lib/settings';

import { SFX_SOURCES } from './sound-sources';

/**
 * Combine's sound (T-0557, T-0575): the web's Sound menu on the phone.
 *
 * Effects are the web's synth voices (src/combine/audio/sfx.ts), rendered
 * offline from that same code (scripts/render-combine-sfx.mjs) for every
 * pack on both palettes; music is the web's five generative tracks
 * (music.ts), rendered to seamless loops (scripts/render-combine-music.mjs).
 * The settings are the web's: a music track or off, an effects pack or off.
 * The web's volume slider isn't here: the phone's own volume buttons set
 * the loudness, and the mix sits at the web's default (MIX). As on the
 * web, the effects' palette follows the music: under
 * Calm piano and Hearth the piano voice in D major, under the rest the
 * handpan in D Kurd. Same event to voice table as the web board
 * (CombineBoard's playFx calls):
 *
 *   placed → place (one of five notes, picked at random)
 *   nope → nope · combine → fuse, rising with the chain (×1..×4+)
 *   combine "close call" → discover · shipped → ship (when it ships)
 *   crumble, hold-crumble, mission missed → crumble
 *   discovery → unlock (first ever) or discover, 250 ms late
 *   chapter-up, daily core complete → age · mission done → discover
 *   over → over
 *
 * Music ducks under the bigger effects with the web's shapes (core.ts duck,
 * sfx.ts duckFor), fades in when the board comes up, and fades out and
 * pauses when the player leaves Combine or the app goes to the background
 * (no background audio). The session is "ambient", like most games: it
 * mixes with the player's own music and stays silent with the ringer off
 * (iOS silent switch, Android silent/vibrate). The app-wide Sound switch
 * (Account) mutes it all.
 */

/** The web's effect names (SfxKind). */
export type Sfx =
  | 'place' | 'fuse' | 'discover' | 'unlock' | 'age' | 'ship' | 'nope' | 'crumble' | 'over'
  // The daily's and the missions' moments (T-0674).
  | 'tick' | 'complete' | 'star' | 'mission';

export const MUSIC_TRACKS = ['drift', 'hearth', 'piano', 'rainfall', 'chimes', 'off'] as const;
export type MusicTrack = (typeof MUSIC_TRACKS)[number];
export const SFX_PACKS = ['classic', 'wood', 'chime', 'kalimba', 'glass', 'off'] as const;
export type SfxPack = (typeof SFX_PACKS)[number];
type Palette = 'piano' | 'handpan';

/** What plays: a setting's track, or the challenge track (T-0724), which
 *  is never a setting: it stands in for the chosen music during a
 *  challenge, and only when music is on. */
type Playing = Exclude<MusicTrack, 'off'> | 'challenge';
const MUSIC_SOURCES: Record<Playing, number> = {
  challenge: require('../../../assets/sounds/music/challenge.m4a'),
  drift: require('../../../assets/sounds/music/drift.m4a'),
  hearth: require('../../../assets/sounds/music/hearth.m4a'),
  piano: require('../../../assets/sounds/music/piano.m4a'),
  rainfall: require('../../../assets/sounds/music/rainfall.m4a'),
  chimes: require('../../../assets/sounds/music/chimes.m4a'),
};

const SAMPLES = [
  'place-0', 'place-1', 'place-2', 'place-3', 'place-4',
  'fuse-1', 'fuse-2', 'fuse-3', 'fuse-4',
  'discover', 'unlock', 'age', 'ship', 'nope', 'crumble', 'over',
  'tick-0', 'tick-1', 'tick-2', 'tick-3', 'tick-4', 'complete', 'star', 'mission',
] as const;
type Sample = (typeof SAMPLES)[number];

/** The saved choices, checked (the store only checks types). Defaults are the web's. */
/** The web's default volume (80 of 100), fixed: the phone's volume buttons do the rest. A volume saved by an earlier build is ignored. */
const MIX = 0.8;

export function soundChoices(s: Settings = getSettings()): { on: boolean; music: MusicTrack; sfxPack: SfxPack } {
  return {
    on: s.sound,
    music: (MUSIC_TRACKS as readonly string[]).includes(s.music) ? (s.music as MusicTrack) : 'piano',
    sfxPack: (SFX_PACKS as readonly string[]).includes(s.sfxPack) ? (s.sfxPack as SfxPack) : 'classic',
  };
}

/** sfx.ts paletteFor: Calm piano and Hearth take the piano palette. */
export function paletteFor(music: MusicTrack): Palette {
  return music === 'piano' || music === 'hearth' ? 'piano' : 'handpan';
}

let moded = false;
function audioMode() {
  if (moded || Platform.OS === 'web') return;
  moded = true;
  void setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers', shouldPlayInBackground: false }).catch(() => {
    moded = false;
  });
}

/* ------------------------------------------------------------------ effects */

/** Two voices for the samples that come thick and fast, so a quick repeat doesn't cut the last one's tail. */
const POOL: Partial<Record<Sample, number>> = { 'place-0': 2, 'place-1': 2, 'place-2': 2, 'place-3': 2, 'place-4': 2, 'fuse-1': 2, 'fuse-2': 2, 'fuse-3': 2, 'fuse-4': 2 };

interface FxSet {
  key: string;
  voices: Map<Sample, { players: AudioPlayer[]; next: number }>;
}
let fxSet: FxSet | null = null;

/** Load (or keep) the players for one pack on one palette; the previous set is released. */
function loadFx(pack: Exclude<SfxPack, 'off'>, palette: Palette): FxSet {
  const key = `${pack}:${palette}`;
  if (fxSet?.key === key) return fxSet;
  releaseFx();
  const voices: FxSet['voices'] = new Map();
  for (const s of SAMPLES) {
    const src = SFX_SOURCES[`${key}:${s}`];
    if (src == null) continue;
    const players = Array.from({ length: POOL[s] ?? 1 }, () => createAudioPlayer(src));
    voices.set(s, { players, next: 0 });
  }
  fxSet = { key, voices };
  return fxSet;
}

function releaseFx() {
  if (!fxSet) return;
  for (const v of fxSet.voices.values()) for (const p of v.players) safe(() => p.remove());
  fxSet = null;
}

function playSample(set: FxSet, s: Sample, volume: number) {
  const v = set.voices.get(s);
  if (!v) return;
  // A free voice if there is one, else the oldest.
  let i = v.players.findIndex((p) => !p.playing);
  if (i < 0) i = v.next;
  v.next = (i + 1) % v.players.length;
  const p = v.players[i];
  safe(() => {
    p.volume = volume;
    // A player that has played to the end must be back at 0 before play(),
    // or it plays from the end (silence): a repeat tap or a quick repeat in
    // play would drop. Fresh players are already at 0.
    if (p.currentTime > 0) {
      void p
        .seekTo(0)
        .then(() => p.play())
        .catch(() => p.play());
    } else {
      p.play();
    }
  });
}

/** sfx.ts duckFor: how far and how long the music dips under each effect. */
function duckFor(kind: Sfx): { db: number; hold: number; release: number } {
  switch (kind) {
    case 'unlock':
      return { db: 6, hold: 400, release: 500 };
    case 'complete':
      return { db: 7, hold: 900, release: 700 };
    case 'discover':
    case 'age':
    case 'over':
    case 'mission':
    case 'star':
      return { db: 5, hold: 300, release: 400 };
    case 'fuse':
      return { db: 5, hold: 200, release: 320 };
    case 'crumble':
      return { db: 0, hold: 0, release: 0 };
    default:
      return { db: 4, hold: 60, release: 240 };
  }
}

/** Play one effect. `arg` is the chain multiplier for `fuse`, the list's progress step (0..4) for `tick`. */
export function sfx(kind: Sfx, arg = 1): void {
  const c = soundChoices();
  if (!c.on || c.sfxPack === 'off') return;
  playEffect(c.sfxPack, paletteFor(c.music), kind, arg);
}

/** A sample of a pack (the sheet's tiles; the web plays `place` when the pack changes). */
export function previewPack(pack: SfxPack): void {
  const c = soundChoices();
  if (!c.on || pack === 'off') return;
  playEffect(pack, paletteFor(c.music), 'place', 1);
}

function playEffect(pack: Exclude<SfxPack, 'off'>, palette: Palette, kind: Sfx, arg: number) {
  audioMode();
  const sample: Sample =
    kind === 'place'
      ? (`place-${Math.floor(Math.random() * 5)}` as Sample)
      : kind === 'fuse'
        ? (`fuse-${Math.max(1, Math.min(4, Math.round(arg)))}` as Sample)
        : kind === 'tick'
          ? (`tick-${Math.max(0, Math.min(4, Math.round(arg)))}` as Sample)
          : kind;
  safe(() => {
    playSample(loadFx(pack, palette), sample, MIX);
    const d = duckFor(kind);
    if (d.db > 0) duck(d.db, d.hold, d.release);
  });
}

/* -------------------------------------------------------------------- sheet */

/* Open state, so the ⋮ More sheet and the native More menu can both open it. */
let sheetOpen = false;
const listeners = new Set<() => void>();
const setOpen = (v: boolean) => {
  sheetOpen = v;
  for (const l of listeners) l();
};
let pending: ReturnType<typeof setTimeout> | null = null;
/** Open the sound sheet; `afterMs` waits for a closing sheet to go first (two native sheets can't overlap). */
export function openSoundSheet(afterMs = 0): void {
  if (pending) clearTimeout(pending);
  pending = null;
  if (afterMs <= 0) return setOpen(true);
  pending = setTimeout(() => {
    pending = null;
    setOpen(true);
  }, afterMs);
}
/** Whether the sound sheet is up (SoundHost renders it). */
export function useSoundSheetOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => sheetOpen,
    () => false,
  );
}

export function closeSoundSheet(): void {
  if (pending) clearTimeout(pending);
  pending = null;
  setOpen(false);
}

/* -------------------------------------------------------------------- music */

const FADE_IN_MS = 1200;
const FADE_OUT_MS = 400;
const TICK_MS = 30;

const music = {
  player: null as AudioPlayer | null,
  track: null as Playing | null,
  /** Fade level 0..1 and where it's heading. */
  fade: 0,
  fadeTo: 0,
  /** Duck: the dip's floor, when it starts to come back, and when it's back. */
  duckFloor: 1,
  duckHoldUntil: 0,
  duckBackAt: 0,
  volume: MIX,
  applied: -1,
  timer: null as ReturnType<typeof setInterval> | null,
};

function duckLevel(now: number): number {
  if (now >= music.duckBackAt) return 1;
  if (now < music.duckHoldUntil) return music.duckFloor;
  const span = music.duckBackAt - music.duckHoldUntil;
  return music.duckFloor + (1 - music.duckFloor) * ((now - music.duckHoldUntil) / span);
}

/** core.ts duck: dip the music by `db`, hold, then come back over `release` ms. Overlapping dips never pump. */
function duck(db: number, hold: number, release: number) {
  if (!music.player || music.fadeTo === 0) return;
  const now = Date.now();
  const floor = Math.min(duckLevel(now), Math.pow(10, -db / 20));
  music.duckFloor = floor;
  music.duckHoldUntil = now + 20 + hold;
  music.duckBackAt = music.duckHoldUntil + release;
  run();
}

function step() {
  const p = music.player;
  if (!p) return stopTimer();
  const now = Date.now();
  if (music.fade !== music.fadeTo) {
    const rate = TICK_MS / (music.fadeTo > music.fade ? FADE_IN_MS : FADE_OUT_MS);
    music.fade = music.fadeTo > music.fade ? Math.min(music.fadeTo, music.fade + rate) : Math.max(music.fadeTo, music.fade - rate);
  }
  const level = music.volume * music.fade * duckLevel(now);
  if (Math.abs(level - music.applied) > 0.002) {
    music.applied = level;
    safe(() => {
      p.volume = level;
    });
  }
  if (music.fade === 0 && music.fadeTo === 0) {
    safe(() => p.pause());
    stopTimer();
  } else if (music.fade === music.fadeTo && now >= music.duckBackAt) {
    stopTimer();
  }
}

function run() {
  if (!music.timer) music.timer = setInterval(step, TICK_MS);
  step();
}

function stopTimer() {
  if (music.timer) clearInterval(music.timer);
  music.timer = null;
}

/** Start, switch, resume or fade out the music to match `want` (a track, or null for silence). */
function setMusic(want: Playing | null, volume: number) {
  music.volume = volume;
  if (!want) {
    if (music.player) {
      music.fadeTo = 0;
      run();
    }
    return;
  }
  audioMode();
  if (music.track !== want || !music.player) {
    // A new track starts at once; the old one stops (the web cuts it in 80 ms).
    dropMusic();
    safe(() => {
      const p = createAudioPlayer(MUSIC_SOURCES[want]);
      p.loop = true;
      p.volume = 0;
      p.play();
      music.player = p;
      music.track = want;
      music.fade = 0;
      music.applied = 0;
    });
  } else if (!music.player.playing) {
    safe(() => music.player?.play());
  }
  music.fadeTo = 1;
  run();
}

function dropMusic() {
  stopTimer();
  const p = music.player;
  music.player = null;
  music.track = null;
  music.fade = 0;
  music.fadeTo = 0;
  music.applied = -1;
  if (p) safe(() => p.remove());
}

/**
 * Bring the sound in line with the settings and whether the board is in
 * front of the player (`active`: Combine focused and the app in the
 * foreground). The sound sheet's host calls it on every change.
 */
export function syncSound(s: Settings, active: boolean, challenge = false): void {
  const c = soundChoices(s);
  setMusic(active && c.on && c.music !== 'off' ? (challenge ? 'challenge' : c.music) : null, MIX);
  if (active && c.on && c.sfxPack !== 'off') {
    // Preload the pack so the first tap plays at once.
    safe(() => loadFx(c.sfxPack as Exclude<SfxPack, 'off'>, paletteFor(c.music)));
  } else if (!c.on || c.sfxPack === 'off') {
    releaseFx();
  }
}

/** Combine left for good: stop the music and let every player go. */
export function releaseSound(): void {
  dropMusic();
  releaseFx();
}

function safe(fn: () => void) {
  try {
    fn();
  } catch {
    // A sound that can't play is never worth an error.
  }
}
