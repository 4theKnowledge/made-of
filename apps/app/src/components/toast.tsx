import { useFocusEffect } from 'expo-router';
import { HeaderHeightContext } from 'expo-router/react-navigation';
import { useCallback, useContext, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/text';
import { Fonts, TileInk } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { claimToastAnchor, newToastHostId, registerToastHost, releaseToastAnchor, toast, useToast, useToastAnchor, useTopToastHost } from '@/lib/toast';

/**
 * The app's alert toast (T-0593, C70), Combine's AlertToast (C62) lifted
 * out: a card that drops in just under the header, over the content, so it
 * never moves the layout. Tap or swipe it up to dismiss; an optional action
 * ("Try again") sits at its end. Raise one with `toast.error(msg)` from
 * lib/toast.ts.
 *
 * `ToastHost` draws the current toast. The root layout mounts one for the
 * whole app; a native sheet that can raise a toast mounts its own (`inSheet`)
 * because the sheet covers the root view. Only the newest host draws.
 */
export function ToastHost({ inSheet = false }: { inSheet?: boolean }) {
  const t = useToast();
  const top = useTopToastHost();
  const anchor = useToastAnchor();
  const insets = useSafeAreaInsets();
  const [mine] = useState(newToastHostId);
  useEffect(() => registerToastHost(mine), [mine]);
  // Web harness only: anchors are page positions, so note where this host starts.
  const [origin, setOrigin] = useState(0);
  const probe = WEB && !inSheet ? <PageY onY={setOrigin} /> : null;
  if (!t || top !== mine) return probe;
  const offset = inSheet ? 0 : anchor !== null ? anchor - origin : insets.top;
  return (
    <>
      {probe}
      <View pointerEvents="box-none" style={[styles.host, { top: offset }]}>
        <AlertToast key={t.id} text={t.text} action={t.action} onDismiss={() => toast.dismiss(t.id)} />
      </View>
    </>
  );
}

const WEB = Platform.OS === 'web';

/** Reports where it sits on the page (web harness). */
function PageY({ onY }: { onY: (y: number) => void }) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  return <View ref={ref} pointerEvents="none" style={styles.probe} onLayout={() => ref.current?.measureInWindow((_x, y) => onY(Math.round(y)))} />;
}

/**
 * Tells the root host where this screen's header ends, while the screen is
 * focused, so toasts sit under the header rather than over its back button.
 * Rendered by the `Screen` frame and by screens with their own frame.
 */
export function ToastAnchor() {
  const h = useContext(HeaderHeightContext) ?? 0;
  const [me] = useState(() => ({}));
  // The web harness draws its tab header above the stack, so there the
  // anchor is where this screen's content starts on the page.
  const [pageY, setPageY] = useState<number | null>(null);
  const at = WEB ? pageY : h > 0 ? h : null;
  useFocusEffect(
    useCallback(() => {
      claimToastAnchor(me, at);
      return () => releaseToastAnchor(me);
    }, [me, at]),
  );
  return WEB ? <PageY onY={setPageY} /> : null;
}

/** The web's `mdin`: drop in 6px and fade, 250 ms. */
function useDropIn(ms = 250) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.set(withTiming(1, { duration: ms }));
  }, [t, ms]);
  return useAnimatedStyle(() => ({ opacity: t.get(), transform: [{ translateY: -6 * (1 - t.get()) }] }));
}

export function AlertToast({
  text,
  onDismiss,
  action,
}: {
  text: string;
  onDismiss: () => void;
  action?: { label: string; onPress: () => void };
}) {
  const c = useTheme();
  const drop = useDropIn();
  const y = useSharedValue(0);
  const pan = usePanGesture({
    minDistance: 6,
    onUpdate: (e) => {
      'worklet';
      y.set(Math.min(0, e.translationY));
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY < -24 || e.velocityY < -500) scheduleOnRN(onDismiss);
      else y.set(withTiming(0, { duration: 150 }));
    },
  });
  const follow = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }], opacity: 1 + y.get() / 80 }));
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[drop, follow, styles.wrap]}>
        <View style={[styles.alert, { borderColor: c.ink, backgroundColor: c.surface }]} accessibilityLiveRegion="polite" testID="app-alert">
          <Pressable onPress={onDismiss} accessibilityRole="button" accessibilityLabel={text} accessibilityHint="Dismisses" style={styles.body}>
            <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, color: c.ink }}>{text}</Text>
            {action ? null : <Text style={{ color: c.muted, fontSize: 18, lineHeight: 18 }}>×</Text>}
          </Pressable>
          {action ? (
            <Pressable
              onPress={() => {
                onDismiss();
                action.onPress();
              }}
              accessibilityRole="button"
              hitSlop={6}
              style={({ pressed }) => [styles.action, { borderColor: c.ink, backgroundColor: pressed ? c.soft : c.bg }]}>
              <Text style={{ fontFamily: Fonts.bold, fontSize: 13, color: c.ink }}>{action.label}</Text>
            </Pressable>
          ) : null}
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  // Over the content's top edge, under the header; above the screens but
  // under the root overlays (welcome, sign-in sheet, version gate).
  host: { position: 'absolute', left: 0, right: 0, alignItems: 'center', paddingTop: 8, paddingHorizontal: 12, zIndex: 70 },
  wrap: { width: '100%', maxWidth: 460 },
  probe: { position: 'absolute', top: 0, left: 0, width: 1, height: 1 },
  alert: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderRadius: 6, paddingRight: 10, boxShadow: `3px 3px 0 ${TileInk}` },
  body: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, paddingLeft: 12, minHeight: 44 },
  action: { minHeight: 36, paddingHorizontal: 12, borderWidth: 1.5, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
});
