import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { Easing, interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import type { Palette } from '@/constants/theme';

/** The spotlight: the web's accent ring with its ripple, drawn round a zone. */
export function Spot({ on, colors: c, radius = 10, style, children }: { on: boolean; colors: Palette; radius?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  return (
    <View style={style}>
      {children}
      {on ? <Ring colors={c} radius={radius} /> : null}
    </View>
  );
}

function Ring({ colors: c, radius }: { colors: Palette; radius: number }) {
  const reduce = useReducedMotion();
  const t = useSharedValue(0);
  useEffect(() => {
    if (!reduce) t.set(withRepeat(withTiming(1, { duration: 1800, easing: Easing.out(Easing.quad) }), -1, false));
  }, [t, reduce]);
  const ripple = useAnimatedStyle(() => {
    const p = Math.min(1, t.get() / 0.7);
    const inset = interpolate(p, [0, 1], [-6, -11]);
    return { top: inset, left: inset, right: inset, bottom: inset, opacity: reduce ? 0 : interpolate(p, [0, 1], [0.7, 0]) };
  });
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View style={[styles.ring, { borderColor: c.accent, borderRadius: radius }]} />
      <Animated.View style={[styles.ripple, { borderColor: c.accent, borderRadius: radius + 2 }, ripple]} />
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { position: 'absolute', top: -4, left: -4, right: -4, bottom: -4, borderWidth: 2 },
  ripple: { position: 'absolute', borderWidth: 2 },
});
