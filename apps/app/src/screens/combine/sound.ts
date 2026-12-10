import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { Platform } from 'react-native';

import { getSettings } from '@/lib/settings';

/**
 * Combine's sound effects (T-0557): the web's synth voices
 * (src/combine/audio/sfx.ts, the default Classic pack on the piano
 * palette), rendered offline from that same code to short samples, so a
 * placement, a chain or a discovery sounds as it does on the web. Same
 * event to voice table as the web board (CombineBoard's playFx calls):
 *
 *   placed → place (one of five pentatonic notes, picked at random)
 *   nope → nope · combine → fuse, rising with the chain (×1..×4+)
 *   combine "close call" → discover · shipped → ship (when it ships)
 *   crumble, hold-crumble, mission missed → crumble
 *   discovery → unlock (first ever) or discover, 250 ms late
 *   chapter-up, daily core complete → age · mission done → discover
 *   over → over
 *
 * Light on battery: a player is made the first time its sound plays and
 * reused after; nothing loads while Sound is off; no background audio.
 * It mixes with the player's own music and stays silent with the ringer
 * off (iOS), like the app's other feedback. The Sound switch (More, and
 * Account settings) turns it all off.
 */

const SOURCES = {
  'place-0': require('../../../assets/sounds/place-0.wav'),
  'place-1': require('../../../assets/sounds/place-1.wav'),
  'place-2': require('../../../assets/sounds/place-2.wav'),
  'place-3': require('../../../assets/sounds/place-3.wav'),
  'place-4': require('../../../assets/sounds/place-4.wav'),
  'fuse-1': require('../../../assets/sounds/fuse-1.wav'),
  'fuse-2': require('../../../assets/sounds/fuse-2.wav'),
  'fuse-3': require('../../../assets/sounds/fuse-3.wav'),
  'fuse-4': require('../../../assets/sounds/fuse-4.wav'),
  discover: require('../../../assets/sounds/discover.wav'),
  unlock: require('../../../assets/sounds/unlock.wav'),
  age: require('../../../assets/sounds/age.wav'),
  ship: require('../../../assets/sounds/ship.wav'),
  nope: require('../../../assets/sounds/nope.wav'),
  crumble: require('../../../assets/sounds/crumble.wav'),
  over: require('../../../assets/sounds/over.wav'),
} as const;

type Sample = keyof typeof SOURCES;

/** The web's effect names (SfxKind). */
export type Sfx = 'place' | 'fuse' | 'discover' | 'unlock' | 'age' | 'ship' | 'nope' | 'crumble' | 'over';

const players = new Map<Sample, AudioPlayer>();
let moded = false;

function player(s: Sample): AudioPlayer {
  let p = players.get(s);
  if (!p) {
    p = createAudioPlayer(SOURCES[s]);
    players.set(s, p);
  }
  return p;
}

/** Play one effect. `arg` is the chain multiplier for `fuse`. */
export function sfx(kind: Sfx, arg = 1): void {
  if (!getSettings().sound) return;
  if (!moded && Platform.OS !== 'web') {
    moded = true;
    void setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers', shouldPlayInBackground: false }).catch(() => {});
  }
  const sample: Sample =
    kind === 'place'
      ? (`place-${Math.floor(Math.random() * 5)}` as Sample)
      : kind === 'fuse'
        ? (`fuse-${Math.max(1, Math.min(4, Math.round(arg)))}` as Sample)
        : kind;
  try {
    const p = player(sample);
    void p.seekTo(0).catch(() => {});
    p.play();
  } catch {
    // A sound that can't play is never worth an error.
  }
}
