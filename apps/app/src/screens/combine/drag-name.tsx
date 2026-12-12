import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, withTiming, type SharedValue } from 'react-native-reanimated';

import { Fonts, TileInk } from '@/constants/theme';

import { cap } from './format';

const GOOD = '#1B8A3A';

/**
 * A dragged tile's name, above it and clear of the finger (T-0650). The
 * caller positions and fades it with an animated style (`bottom`,
 * `opacity`): it sits outside any scale on the tile, so it reads the same
 * whatever the tile's size. Only for tiles in play, whose names are shown
 * anyway.
 *
 * With `verdict` (0 none, 1 a good drop, 2 a refused one) the tag says
 * where the tile would land (T-0651): green with ✓ or red with ✕, popping
 * with `pop` as it changes. No badge on the tile.
 */
export function DragName({
  name,
  style,
  verdict,
  pop,
  bad,
}: {
  name: string;
  style: ComponentProps<typeof Animated.View>['style'];
  verdict?: SharedValue<number>;
  pop?: SharedValue<number>;
  bad?: string;
}) {
  const badColor = bad ?? '#C62828';
  const tag = useAnimatedStyle(() => {
    const v = verdict ? verdict.get() : 0;
    return {
      backgroundColor: withTiming(v === 1 ? GOOD : v === 2 ? badColor : TileInk, { duration: 120 }),
      transform: [{ scale: pop ? 1 + (pop.get() - 1) * -0.25 : 1 }],
    };
  });
  const markSlot = useAnimatedStyle(() => ({ width: withTiming(verdict && verdict.get() !== 0 ? 16 : 0, { duration: 120 }) }));
  const ok = useAnimatedStyle(() => ({ opacity: verdict && verdict.get() === 1 ? 1 : 0 }));
  const no = useAnimatedStyle(() => ({ opacity: verdict && verdict.get() === 2 ? 1 : 0 }));
  return (
    <Animated.View pointerEvents="none" style={[styles.wrap, style]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Animated.View style={[styles.tag, tag]}>
        {verdict ? (
          <Animated.View style={[styles.mark, markSlot]}>
            <Animated.Text maxFontSizeMultiplier={1.2} style={[styles.text, styles.markText, ok]}>
              ✓
            </Animated.Text>
            <Animated.Text maxFontSizeMultiplier={1.2} style={[styles.text, styles.markText, no]}>
              ✕
            </Animated.Text>
          </Animated.View>
        ) : null}
        <Animated.Text numberOfLines={3} maxFontSizeMultiplier={1.2} style={[styles.text, styles.name]}>
          {cap(name)}
        </Animated.Text>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Wide enough for a long name, centred over the tile.
  wrap: { position: 'absolute', left: -120, right: -120, alignItems: 'center', zIndex: 5 },
  // Long names wrap at spaces, up to three lines, growing upward (the tag
  // is anchored at its bottom), rather than spreading over the board (T-0652).
  tag: { flexDirection: 'row', alignItems: 'center', maxWidth: 160, borderRadius: 4, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: TileInk },
  text: { fontFamily: Fonts.bold, fontSize: 13, lineHeight: 17, color: '#FFFFFF', flexShrink: 1 },
  name: { textAlign: 'center' },
  mark: { height: 17, overflow: 'hidden', alignSelf: 'center' },
  markText: { position: 'absolute', left: 0, top: 0 },
});
