import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Text } from '@/components/text';
import { Border, Fonts, TierFill } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import type { MoveDelta } from './api';
import { squaresLabel } from './game';

/** The web's `.btn` / `.cbh`: ink-bordered, 44pt tall, press feedback. */
export function LinkButton({
  label,
  onPress,
  disabled,
  style,
  primary,
}: {
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  primary?: boolean;
}) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.button,
        {
          borderColor: disabled ? c.line : c.ink,
          backgroundColor: primary && !disabled ? c.ink : pressed ? c.soft : c.surface,
          transform: [{ translateY: pressed ? 1 : 0 }],
        },
        style,
      ]}>
      <Text
        numberOfLines={1}
        style={{ fontFamily: Fonts.medium, fontSize: 14, color: disabled ? c.muted : primary ? c.bg : c.ink }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Green / yellow / red move squares: closer / level / further. */
export function Squares({ deltas, size = 14 }: { deltas: MoveDelta[]; size?: number }) {
  const c = useTheme();
  if (deltas.length === 0) return null;
  return (
    <View accessibilityRole="image" accessibilityLabel={squaresLabel(deltas)} style={styles.squares}>
      {deltas.map((d, i) => (
        <View
          key={i}
          style={{
            width: size,
            height: size,
            borderRadius: 3,
            borderWidth: 1,
            borderColor: c.ink,
            backgroundColor: d === 'closer' ? TierFill.N : d === 'same' ? TierFill.M : TierFill.P,
          }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    borderWidth: Border.width,
    borderRadius: Border.radius,
    minHeight: 44,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  squares: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
});
