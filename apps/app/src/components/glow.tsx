import { useEffect } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

/**
 * Focus, selection and drop targets, without touching layout (T-0649): a
 * soft halo drawn outside the view as box shadows, which take no space, so
 * nothing around it moves. It blooms in, then breathes gently; Reduce
 * Motion holds it still at full strength. Never thicken a border to show
 * state: put a Glow inside the view instead (the design spec, §5).
 *
 * Render it as a child of the view it rings (absolutely positioned, no
 * touches). `inset` pulls it out past the view's edge, or in with a
 * negative value. `level` (0 to 1, on the UI thread) fades it in and out
 * without a re-render, for states a drag drives.
 */
export function Glow({
  color,
  radius = 4,
  ring = 2,
  blur = 12,
  inset = 0,
  breathe = true,
  pace = 1100,
  level,
  style,
}: {
  /** Half a breath, in ms: lower shimmers faster (a challenge, T-0737). */
  pace?: number;
  color: string;
  radius?: number;
  /** The crisp halo's width, drawn outside the edge. */
  ring?: number;
  /** The soft bloom's spread. */
  blur?: number;
  inset?: number;
  breathe?: boolean;
  level?: Readonly<Pick<SharedValue<number>, 'get'>>;
  style?: StyleProp<ViewStyle>;
}) {
  const reduce = useReducedMotion();
  const o = useSharedValue(reduce ? 1 : 0);
  const s = useSharedValue(reduce ? 1 : 0.92);
  useEffect(() => {
    if (reduce) {
      o.set(1);
      s.set(1);
      return;
    }
    const ease = Easing.inOut(Easing.sin);
    s.set(withTiming(1, { duration: 260, easing: Easing.out(Easing.back(2)) }));
    o.set(
      breathe
        ? withSequence(
            withTiming(1, { duration: 180 }),
            withDelay(
              200,
              withRepeat(withSequence(withTiming(0.55, { duration: pace, easing: ease }), withTiming(1, { duration: pace, easing: ease })), -1, false),
            ),
          )
        : withTiming(1, { duration: 180 }),
    );
  }, [o, s, reduce, breathe, pace]);
  const anim = useAnimatedStyle(() => ({
    opacity: o.get() * (level ? level.get() : 1),
    transform: [{ scale: s.get() }],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          top: -inset,
          left: -inset,
          right: -inset,
          bottom: -inset,
          borderRadius: radius,
          boxShadow: `0 0 0 ${ring}px ${color}, 0 0 ${blur}px ${Math.round(ring / 2)}px ${color}`,
        },
        style,
        anim,
      ]}
    />
  );
}
