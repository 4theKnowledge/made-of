import * as Haptics from 'expo-haptics';
import { AndroidHaptics, ImpactFeedbackStyle, NotificationFeedbackType } from 'expo-haptics';
import { Platform } from 'react-native';

import { getSettings } from '@/lib/settings';

/**
 * Haptics as named game events (runbook Phase 4, T-0525), so the feel is
 * tuned in one place: the FEEL table below. Callers say what happened
 * (`haptic('move')`), never how it should buzz.
 *
 * - iOS: UIKit feedback generators via expo-haptics. iOS mutes them when
 *   System Haptics is off in Settings, so the system switch is honoured
 *   for free.
 * - Android: `performHapticFeedback` constants, which follow the system
 *   touch-feedback setting and need no VIBRATE permission. Newer constants
 *   throw on older Android, so each event lists fallbacks, tried in order.
 * - Web: a no-op.
 * - Everywhere: off when the Haptics switch in Account settings is off.
 *
 * Safe to call from a Reanimated worklet through `runOnJS(haptic)`.
 */

type IosFeel =
  | { impact: ImpactFeedbackStyle }
  | { notify: NotificationFeedbackType }
  | 'select';

interface Feel {
  /** iOS feel. An array rises with `step` (the last entry repeats). */
  ios: IosFeel | IosFeel[];
  /** Android constants, preferred first, each falling back to the next. */
  android: AndroidHaptics[];
  /** Drop repeats closer together than this, so fast chains don't buzz continuously. */
  gapMs?: number;
  /**
   * More taps after the first, each `at` ms after it (T-0674), so the big
   * moments land as a little pattern rather than one buzz.
   */
  then?: { at: number; ios: IosFeel; android: AndroidHaptics[] }[];
}

const I = ImpactFeedbackStyle;
const N = NotificationFeedbackType;
const A = AndroidHaptics;

export const FEEL = {
  // Link (Phase 5)
  /** A valid step along the chain. */
  move: { ios: { impact: I.Light }, android: [A.Context_Click], gapMs: 40 },
  /** A step that isn't a real link. */
  wrong: { ios: { notify: N.Error }, android: [A.Reject, A.Long_Press] },
  /** Reached the goal. */
  solved: { ios: { notify: N.Success }, android: [A.Confirm, A.Long_Press] },
  /** A hint revealed. */
  hint: { ios: 'select', android: [A.Segment_Tick, A.Clock_Tick] },

  // Combine (Phase 6, runbook section 8)
  /** The hold turned a page (T-0655). */
  page: { ios: 'select', android: [A.Segment_Tick, A.Clock_Tick], gapMs: 60 },
  /** A dragged tile crossed onto a new board square or the hold (T-0660). */
  over: { ios: 'select', android: [A.Segment_Tick, A.Clock_Tick], gapMs: 40 },
  /** Picked up a tile. */
  pickup: { ios: { impact: I.Soft }, android: [A.Drag_Start, A.Virtual_Key], gapMs: 40 },
  /** Dropped a tile on another one. */
  drop: { ios: { impact: I.Rigid }, android: [A.Gesture_End, A.Virtual_Key], gapMs: 40 },
  /** A recipe made something. */
  made: { ios: { impact: I.Medium }, android: [A.Confirm, A.Context_Click] },
  /** Made something new to the collection. */
  discovery: { ios: { notify: N.Success }, android: [A.Confirm, A.Long_Press] },
  /** A first-ever find (the "unlock"): the success, then a heavier thump (T-0674). */
  unlock: {
    ios: { notify: N.Success },
    android: [A.Confirm, A.Long_Press],
    then: [{ at: 220, ios: { impact: I.Heavy }, android: [A.Long_Press] }],
  },
  /** Each step of a chain, rising: pass the step number (1, 2, 3...). */
  chain: { ios: [{ impact: I.Light }, { impact: I.Medium }, { impact: I.Heavy }], android: [A.Segment_Tick, A.Clock_Tick], gapMs: 70 },
  /** A mission complete: success, then a firm tap (T-0674). */
  mission: {
    ios: { notify: N.Success },
    android: [A.Confirm, A.Long_Press],
    then: [{ at: 180, ios: { impact: I.Medium }, android: [A.Context_Click, A.Virtual_Key] }],
  },
  /** A daily core item found: success, then a light tick (T-0674). */
  coreItem: {
    ios: { notify: N.Success },
    android: [A.Confirm, A.Long_Press],
    then: [{ at: 140, ios: { impact: I.Light }, android: [A.Segment_Tick, A.Clock_Tick] }],
  },
  /**
   * The daily's core list complete, the rarest moment, so the biggest
   * (T-0674, T-0713): a roll that speeds up from light to heavy, a beat, a
   * heavy-heavy-rigid landing, the system success, then an echo and a soft
   * afterglow. About a second and a half, under the run-up and held chord.
   */
  coreComplete: {
    ios: { impact: I.Light },
    android: [A.Segment_Tick, A.Clock_Tick],
    then: [
      { at: 75, ios: { impact: I.Light }, android: [A.Segment_Tick, A.Clock_Tick] },
      { at: 140, ios: { impact: I.Medium }, android: [A.Context_Click, A.Virtual_Key] },
      { at: 195, ios: { impact: I.Medium }, android: [A.Context_Click, A.Virtual_Key] },
      { at: 240, ios: { impact: I.Heavy }, android: [A.Long_Press] },
      { at: 280, ios: { impact: I.Heavy }, android: [A.Long_Press] },
      { at: 470, ios: { impact: I.Heavy }, android: [A.Long_Press] },
      { at: 540, ios: { impact: I.Heavy }, android: [A.Long_Press] },
      { at: 610, ios: { impact: I.Rigid }, android: [A.Long_Press] },
      { at: 800, ios: { notify: N.Success }, android: [A.Confirm, A.Long_Press] },
      { at: 1120, ios: { impact: I.Medium }, android: [A.Context_Click, A.Virtual_Key] },
      { at: 1420, ios: { impact: I.Soft }, android: [A.Gesture_End, A.Virtual_Key] },
    ],
  },
  /** A daily bonus item found: a light, light, medium sparkle (T-0674). */
  bonus: {
    ios: { impact: I.Light },
    android: [A.Segment_Tick, A.Clock_Tick],
    then: [
      { at: 70, ios: { impact: I.Light }, android: [A.Segment_Tick, A.Clock_Tick] },
      { at: 150, ios: { impact: I.Medium }, android: [A.Context_Click, A.Virtual_Key] },
    ],
  },
  /**
   * Reached a new level or chapter (T-0711): a roll that builds from light
   * to heavy, a beat, a heavy double thump, the system success, then a soft
   * afterglow. About a second, under the chapter toast.
   */
  levelUp: {
    ios: { impact: I.Light },
    android: [A.Segment_Tick, A.Clock_Tick],
    then: [
      { at: 70, ios: { impact: I.Light }, android: [A.Segment_Tick, A.Clock_Tick] },
      { at: 135, ios: { impact: I.Medium }, android: [A.Context_Click, A.Virtual_Key] },
      { at: 195, ios: { impact: I.Medium }, android: [A.Context_Click, A.Virtual_Key] },
      { at: 250, ios: { impact: I.Heavy }, android: [A.Long_Press] },
      { at: 430, ios: { impact: I.Heavy }, android: [A.Long_Press] },
      { at: 500, ios: { impact: I.Rigid }, android: [A.Long_Press] },
      { at: 680, ios: { notify: N.Success }, android: [A.Confirm, A.Long_Press] },
      { at: 980, ios: { impact: I.Soft }, android: [A.Gesture_End, A.Virtual_Key] },
    ],
  },
  /** Passed your best score mid-game (T-0719): a quick rising sparkle that
   *  lands on the system success. Below a level up, above a mission. */
  newBest: {
    ios: { impact: I.Light },
    android: [A.Segment_Tick, A.Clock_Tick],
    then: [
      { at: 60, ios: { impact: I.Light }, android: [A.Segment_Tick, A.Clock_Tick] },
      { at: 120, ios: { impact: I.Medium }, android: [A.Context_Click, A.Virtual_Key] },
      { at: 190, ios: { impact: I.Heavy }, android: [A.Long_Press] },
      { at: 340, ios: { notify: N.Success }, android: [A.Confirm, A.Long_Press] },
    ],
  },
  /** A challenge level begins (T-0724): a low, heavy build that ends on a
   *  warning. Ominous where a level up is bright. */
  challenge: {
    ios: { impact: I.Heavy },
    android: [A.Long_Press],
    then: [
      { at: 180, ios: { impact: I.Heavy }, android: [A.Long_Press] },
      { at: 360, ios: { impact: I.Rigid }, android: [A.Context_Click, A.Virtual_Key] },
      { at: 640, ios: { notify: N.Warning }, android: [A.Reject, A.Long_Press] },
    ],
  },
  /** A drop that made nothing. */
  mistake: { ios: { notify: N.Warning }, android: [A.Reject, A.Long_Press] },
  /** A tile crumbled away. */
  crumble: { ios: { impact: I.Soft }, android: [A.Segment_Frequent_Tick, A.Clock_Tick], gapMs: 150 },
  /** Lost a life. */
  lifeLost: { ios: { notify: N.Error }, android: [A.Reject, A.Long_Press] },
  /** The run is over: a soft warning under the sound (T-0674). */
  gameOver: { ios: { notify: N.Warning }, android: [A.Reject, A.Long_Press] },

  // Lists
  /** Explore's letter index moved to another letter (T-0563). */
  scrub: { ios: 'select', android: [A.Segment_Tick, A.Clock_Tick], gapMs: 30 },
  /** A different option picked in a chooser (sound tiles, segmented choices). */
  pick: { ios: 'select', android: [A.Segment_Tick, A.Clock_Tick] },

  // Admin
  /** A swipe passed its threshold and will act on release (T-0759). */
  swipe: { ios: { impact: I.Medium }, android: [A.Gesture_Start, A.Context_Click] },
  /** KB proposals approved (T-0759). */
  approve: { ios: { notify: N.Success }, android: [A.Confirm, A.Long_Press] },
  /** KB proposals rejected, or a change reverted (T-0759). */
  reject: { ios: { notify: N.Warning }, android: [A.Reject, A.Long_Press] },
} satisfies Record<string, Feel>;

export type HapticEvent = keyof typeof FEEL;

/** Every event name, in table order (the Account "Try haptics" row cycles through them). */
export const HAPTIC_EVENTS = Object.keys(FEEL) as HapticEvent[];

/** Whether this platform can buzz at all (the switch still saves on web). */
export const hapticsSupported = Platform.OS === 'ios' || Platform.OS === 'android';

const lastAt = new Map<HapticEvent, number>();
/** Android constants this device rejected, so we skip straight to the fallback. */
const unsupported = new Set<AndroidHaptics>();

/** Play the feel for a game event. Fire and forget: never throws, never awaits. */
export function haptic(event: HapticEvent, step = 1): void {
  if (!hapticsSupported || !getSettings().haptics) return;
  const feel: Feel = FEEL[event];

  const now = Date.now();
  if (feel.gapMs && now - (lastAt.get(event) ?? -Infinity) < feel.gapMs) return;
  lastAt.set(event, now);

  const ios = Array.isArray(feel.ios) ? feel.ios[Math.min(Math.max(step, 1), feel.ios.length) - 1] : feel.ios;
  buzz(ios, feel.android);
  for (const t of feel.then ?? []) setTimeout(() => buzz(t.ios, t.android), t.at);
}

function buzz(ios: IosFeel, android: AndroidHaptics[]): void {
  if (Platform.OS === 'android') {
    void playAndroid(android.filter((t) => !unsupported.has(t)));
    return;
  }
  const done =
    ios === 'select'
      ? Haptics.selectionAsync()
      : 'impact' in ios
        ? Haptics.impactAsync(ios.impact)
        : Haptics.notificationAsync(ios.notify);
  done.catch(() => {});
}

async function playAndroid(types: AndroidHaptics[]) {
  for (const t of types) {
    try {
      await Haptics.performAndroidHapticsAsync(t);
      return;
    } catch {
      unsupported.add(t);
    }
  }
}
