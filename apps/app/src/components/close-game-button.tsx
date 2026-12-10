import { router } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useTheme } from '@/hooks/use-theme';

/**
 * Leave a game (T-0552). The game carries on: its state is already saved,
 * and the now-playing bar brings it back. Opened from a deep link (nothing
 * to go back to), it lands on Play. Games now live in the Play tab's stack
 * with a normal Back button, so Link no longer uses this; kept for screens
 * that still want an explicit close.
 */
export function CloseGameButton({ label = 'Close the game' }: { label?: string }) {
  const c = useTheme();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <Pressable
      onPress={close}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="The game is saved. The bar at the bottom of the screen brings you back."
      hitSlop={8}
      style={({ pressed }) => [styles.button, pressed && { backgroundColor: c.soft }]}>
      <Svg width={18} height={18} viewBox="0 0 18 18" aria-hidden>
        <Path d="M4 4l10 10M14 4 4 14" stroke={c.ink} strokeWidth={2} strokeLinecap="round" />
      </Svg>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
