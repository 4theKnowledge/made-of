import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { Text } from '@/components/text';
import { Fonts, type Palette } from '@/constants/theme';
import { deviceStore } from '@/lib/device-store';

import { combineRunApi, type TutorialStep } from './api';
import { CbButton, Sheet } from './sheets';

/**
 * The guided tutorial's chrome (T-0557), after the web's TutorialOverlay:
 * the coach card docked under the top bar (lesson, back, step dots, the
 * lesson list, ×, the tip and the info step's button), the spotlight
 * ring on the step's zone, and the "New to Combine?" nudge. The lessons
 * themselves run on the server (POST /api/combine/tutorial).
 */

/** The web's localStorage key, kept per device here. */
const SEEN_KEY = 'combine:tutorial-seen';

export function markTutorialSeen(signedIn: boolean) {
  deviceStore.set(SEEN_KEY, '1');
  if (signedIn) void combineRunApi.markTutorialSeen();
}

/** Whether to offer the tutorial: never seen on this device, nor (signed
 *  in) on the account. Null until known. */
export function useTutorialSeen(signedIn: boolean): [boolean | null, () => void] {
  const local = deviceStore.get(SEEN_KEY) === '1';
  const [server, setServer] = useState<boolean | null>(null);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (local || !signedIn) return;
    let live = true;
    void combineRunApi.tutorialSeen().then((s) => live && setServer(s ?? false));
    return () => {
      live = false;
    };
  }, [local, signedIn]);
  const seen = local || dismissed ? true : signedIn ? server : false;
  return [seen, () => setDismissed(true)];
}

/** "New to Combine? Play a short guided tutorial." with Try it / Not now. */
export function TutorialNudge({ colors: c, onTry, onDismiss }: { colors: Palette; onTry: () => void; onDismiss: () => void }) {
  return (
    <View accessibilityRole="summary" accessibilityLiveRegion="polite" style={[styles.nudge, { borderColor: c.ink, backgroundColor: c.bg, boxShadow: `4px 4px 0 ${c.ink}` }]}>
      <Text style={{ fontSize: 13.5, lineHeight: 19, color: c.ink }}>New to Combine? Play a short guided tutorial.</Text>
      <View style={styles.nudgeActions}>
        <CbButton label="Try it" primary onPress={onTry} colors={c} style={styles.small} />
        <CbButton label="Not now" onPress={onDismiss} colors={c} style={styles.small} />
      </View>
    </View>
  );
}

/** The nudge as a small sheet over the game (D21): it never takes the board's room. Swiping it away is Not now. */
export function TutorialNudgeSheet({ open, colors: c, onTry, onDismiss }: { open: boolean; colors: Palette; onTry: () => void; onDismiss: () => void }) {
  return (
    <Sheet open={open} onClose={onDismiss} colors={c} label="Tutorial">
      <Text accessibilityLiveRegion="polite" style={{ fontSize: 15, lineHeight: 21, color: c.ink, fontFamily: Fonts.bold }}>
        New to Combine? Play a short guided tutorial.
      </Text>
      <View style={styles.nudgeSheetActions}>
        <CbButton label="Not now" onPress={onDismiss} colors={c} style={styles.flexBtn} />
        <CbButton label="Try it" primary onPress={onTry} colors={c} style={styles.flexBtn} />
      </View>
    </Sheet>
  );
}

/** The coach card, docked where the tip line sits. */
export function CoachCard({
  step,
  nudge,
  done,
  colors: c,
  onNext,
  onBack,
  onJump,
  onExit,
}: {
  step: TutorialStep;
  nudge: number;
  done: ReadonlySet<number>;
  colors: Palette;
  onNext: () => void;
  onBack: (step: number) => void;
  onJump: (lesson: number) => void;
  onExit: () => void;
}) {
  const [listFor, setListFor] = useState<string | null>(null);
  const key = `${step.lesson}:${step.step}`;
  // The list closes whenever the step moves on, as on the web.
  const listOpen = listFor === key;
  const shake = useSharedValue(0);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (nudge === 0 || reduce) return;
    shake.set(
      withSequence(
        withTiming(-6, { duration: 60 }),
        withTiming(6, { duration: 80 }),
        withTiming(-4, { duration: 80 }),
        withTiming(3, { duration: 80 }),
        withTiming(0, { duration: 80 }),
      ),
    );
  }, [nudge, shake, reduce]);
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.get() }] }));
  const last = step.step === step.steps - 1;
  return (
    <Animated.View
      accessibilityLabel={`Tutorial: ${step.title}`}
      style={[styles.coach, { borderColor: c.ink, backgroundColor: c.bg, boxShadow: `4px 4px 0 ${c.ink}` }, shakeStyle]}>
      <View style={styles.head}>
        <Text numberOfLines={1} style={[styles.lesson, { color: c.muted }]}>
          {step.lesson + 1}/{step.lessons.length} · {step.title}
        </Text>
        <View style={styles.nav}>
          <Pressable
            onPress={() => onBack(step.step - 1)}
            disabled={step.step === 0}
            accessibilityRole="button"
            accessibilityLabel="Previous step"
            hitSlop={6}
            style={[styles.back, { opacity: step.step === 0 ? 0.25 : 1 }]}>
            <Svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke={c.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <Path d="M10 3.5 5.5 8l4.5 4.5" />
            </Svg>
          </Pressable>
          <View style={styles.dots}>
            {Array.from({ length: step.steps }, (_, i) =>
              i < step.step ? (
                <Pressable
                  key={i}
                  onPress={() => onBack(i)}
                  hitSlop={{ top: 9, bottom: 9, left: 3, right: 3 }}
                  accessibilityRole="button"
                  accessibilityLabel={`Back to step ${i + 1} of ${step.steps}`}
                  style={[styles.dot, { borderColor: c.ink, backgroundColor: c.ink }]}
                />
              ) : (
                <View
                  key={i}
                  accessibilityLabel={i === step.step ? `Step ${i + 1} of ${step.steps}` : undefined}
                  style={[styles.dot, { borderColor: c.ink, opacity: i === step.step ? 1 : 0.35 }, i === step.step && { backgroundColor: c.accent }]}
                />
              ),
            )}
          </View>
        </View>
        <Pressable
          onPress={() => setListFor(listOpen ? null : key)}
          accessibilityRole="button"
          accessibilityState={{ expanded: listOpen }}
          accessibilityLabel="Choose a lesson"
          style={[styles.lessonsBtn, { borderColor: c.ink, backgroundColor: listOpen ? c.ink : c.bg }]}>
          <Svg width={13} height={13} viewBox="0 0 16 16" fill="none" stroke={listOpen ? c.bg : c.ink} strokeWidth={1.8} strokeLinecap="round">
            <Path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h0M2.5 8h0M2.5 12h0" />
          </Svg>
          <Text style={{ fontFamily: Fonts.bold, fontSize: 12.5, color: listOpen ? c.bg : c.ink }}>Lessons</Text>
        </Pressable>
        <Pressable onPress={onExit} accessibilityRole="button" accessibilityLabel="Exit tutorial" hitSlop={8} style={styles.close}>
          <Text style={{ fontSize: 20, lineHeight: 22, color: c.ink }}>×</Text>
        </Pressable>
      </View>
      {listOpen ? (
        <View accessibilityLabel="Lessons" style={{ gap: 2, marginTop: 4 }}>
          {step.lessons.map((title, i) => {
            const on = i === step.lesson;
            return (
              <Pressable
                key={title}
                onPress={() => onJump(i)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={({ pressed }) => [styles.lessonRow, (on || pressed) && { backgroundColor: c.soft }]}>
                <View style={[styles.n, { borderColor: on ? c.accent : c.ink, backgroundColor: on ? c.accent : 'transparent' }]}>
                  <Text style={{ fontFamily: Fonts.mono, fontSize: 11, color: on ? c.bg : c.ink }}>{done.has(i) ? '✓' : i + 1}</Text>
                </View>
                <Text style={{ flex: 1, fontSize: 14, fontFamily: on ? Fonts.bold : undefined, color: c.ink }}>{title}</Text>
                {on ? <Text style={[styles.restart, { color: c.muted }]}>RESTART</Text> : null}
              </Pressable>
            );
          })}
        </View>
      ) : (
        <View style={styles.main}>
          {step.next ? (
            <View style={styles.actions}>
              {last ? (
                <Pressable
                  onPress={() => onJump(step.lesson)}
                  accessibilityRole="button"
                  accessibilityLabel="Replay lesson"
                  style={[styles.replay, { borderColor: c.ink, backgroundColor: c.surface }]}>
                  <Svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke={c.ink} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                    <Path d="M3 8a5 5 0 1 0 1.6-3.7M3 2.5v2.8h2.8" />
                  </Svg>
                </Pressable>
              ) : null}
              <CbButton label={step.next} primary onPress={onNext} colors={c} style={styles.nextBtn} testID="combine-tutorial-next" />
            </View>
          ) : null}
          <Text accessibilityLiveRegion="polite" style={[styles.tip, { color: c.ink }]}>
            {step.tip}
          </Text>
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  nudgeSheetActions: { flexDirection: 'row', gap: 8 },
  flexBtn: { flex: 1 },
  abs: { position: 'absolute', left: 0, top: 0 },
  nudge: { gap: 8, padding: 10, paddingHorizontal: 12, borderWidth: 2.5, borderRadius: 6 },
  nudgeActions: { flexDirection: 'row', gap: 6, justifyContent: 'flex-end' },
  small: { minHeight: 36, paddingHorizontal: 12 },
  coach: { paddingTop: 8, paddingHorizontal: 12, paddingBottom: 10, borderWidth: 2.5, borderRadius: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 22, marginBottom: 4 },
  lesson: { flexShrink: 1, fontFamily: Fonts.mono, fontSize: 10.5, letterSpacing: 0.6, textTransform: 'uppercase' },
  nav: { flexDirection: 'row', alignItems: 'center', gap: 2, marginLeft: 'auto' },
  back: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', alignItems: 'center' },
  dot: { width: 6, height: 6, borderRadius: 3, borderWidth: 1.5, marginHorizontal: 2 },
  lessonsBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 28, paddingHorizontal: 9, borderWidth: 1.5, borderRadius: 999 },
  close: { marginRight: -4, paddingHorizontal: 2 },
  lessonRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36, paddingVertical: 4, paddingHorizontal: 6, borderRadius: 6 },
  n: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  restart: { fontFamily: Fonts.mono, fontSize: 10, letterSpacing: 0.6 },
  main: { minHeight: 3 * 1.36 * 14 },
  actions: { flexDirection: 'row', gap: 6, alignSelf: 'flex-end', marginBottom: 6 },
  replay: { width: 30, height: 30, borderWidth: 1.5, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  nextBtn: { minHeight: 30, height: 30, paddingHorizontal: 12 },
  tip: { fontSize: 14, lineHeight: 19 },
});

/** Fingertip position inside the 44px hand (the web's TIP, scaled). */
const TIP = { x: 19 * (44 / 40), y: 7 * (44 / 40) };
const HAND_MS = 2200;
const HAND_EVERY_MS = 3400;

/**
 * The web's gesture hand (T-0413): a ghost hand dragging the step's tray
 * tile onto the board every few seconds, same keyframes and timing. It
 * bows out for the rest of the step once the player touches a tile.
 * Points are in the parent's coordinates; `tile` is the ghost (60% opacity).
 */
export function GestureHand({
  from,
  to,
  tileSize,
  targetSize,
  tile,
  colors: c,
}: {
  from: { x: number; y: number };
  to: { x: number; y: number };
  tileSize: number;
  targetSize: number;
  tile: ReactNode;
  colors: Palette;
}) {
  const reduce = useReducedMotion();
  const t = useSharedValue(0);
  useEffect(() => {
    if (reduce) return;
    const play = () => {
      t.set(0);
      t.set(withTiming(1, { duration: HAND_MS, easing: Easing.inOut(Easing.quad) }));
    };
    const first = setTimeout(play, 700);
    const loop = setInterval(play, HAND_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(loop);
    };
  }, [t, reduce]);
  const s = Math.min(1, targetSize / tileSize);
  const hand = useAnimatedStyle(() => {
    const v = t.get();
    const k = interpolate(v, [0, 0.22, 0.62], [0, 0, 1], 'clamp');
    return {
      opacity: v === 0 ? 0 : interpolate(v, [0, 0.12, 0.86, 1], [0, 1, 1, 0]),
      transform: [
        { translateX: from.x + (to.x - from.x) * k - TIP.x },
        { translateY: from.y + (to.y - from.y) * k - TIP.y },
        { scale: interpolate(v, [0, 0.12, 0.22, 0.62, 0.72, 1], [1, 1, 0.85, 0.85, 1, 1]) },
      ],
    };
  });
  const ghost = useAnimatedStyle(() => {
    const v = t.get();
    const k = interpolate(v, [0, 0.3, 0.62], [0, 0, 1], 'clamp');
    return {
      opacity: interpolate(v, [0, 0.22, 0.3, 0.86, 1], [0, 0, 0.6, 0.6, 0]),
      transform: [
        { translateX: from.x + (to.x - from.x) * k - tileSize / 2 },
        { translateY: from.y + (to.y - from.y) * k - tileSize / 2 },
        { scale: 1 + (s - 1) * k },
      ],
    };
  });
  if (reduce) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View style={[styles.abs, ghost]}>{tile}</Animated.View>
      <Animated.View style={[styles.abs, hand, { filter: [{ dropShadow: { offsetX: 2, offsetY: 2, standardDeviation: 0, color: c.ink } }] }]}>
        <Svg width={44} height={44} viewBox="0 0 24 24" fill={c.bg} stroke={c.ink} strokeWidth={1.5} strokeLinejoin="round">
          <Path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V10h.5V8.5a1.5 1.5 0 0 1 3 0V10h.5v-.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.8-2.4L4.6 14.4a1.5 1.5 0 0 1 2.3-1.9L9 14.5z" />
        </Svg>
      </Animated.View>
    </View>
  );
}
