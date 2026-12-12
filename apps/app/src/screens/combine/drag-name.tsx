import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import Animated from 'react-native-reanimated';

import { Text } from '@/components/text';
import { Fonts, TileInk } from '@/constants/theme';

import { cap } from './format';

/**
 * A dragged tile's name, above it and clear of the finger (T-0650). The
 * caller positions and fades it with an animated style (`bottom`,
 * `opacity`): it sits outside any scale on the tile, so it reads the same
 * whatever the tile's size. Only for tiles in play, whose names are shown
 * anyway.
 */
export function DragName({ name, style }: { name: string; style: ComponentProps<typeof Animated.View>['style'] }) {
  return (
    <Animated.View pointerEvents="none" style={[styles.wrap, style]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={styles.text}>
        {cap(name)}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Wide enough for a long name, centred over the tile.
  wrap: { position: 'absolute', left: -120, right: -120, alignItems: 'center', zIndex: 5 },
  text: {
    fontFamily: Fonts.bold,
    fontSize: 13,
    lineHeight: 17,
    color: '#FFFFFF',
    backgroundColor: TileInk,
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: 'hidden',
    maxWidth: 220,
  },
});
