import { Pressable, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useTheme } from '@/hooks/use-theme';

/**
 * A header icon button (T-0812): a 20pt line icon on a 44pt press target,
 * with no ring or fill of its own. iOS 26 draws a glass circle around every
 * header item, so a ring of ours read as a circle in a circle; Android's
 * headers have bare icons too. Pressed, it dims. `color` tints the icon
 * (a toggle's on state).
 */
export function HeaderButton({ label, d, onPress, color }: { label: string; d: string; onPress: () => void; color?: string }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
      <Svg width={20} height={20} viewBox="0 0 24 24" aria-hidden>
        <Path d={d} fill="none" stroke={color ?? c.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.5 },
});
