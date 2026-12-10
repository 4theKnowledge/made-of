import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Border, Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * A segmented control in the web's ink style: one bordered strip, equal
 * segments, the picked one filled with ink. Pressable rather than
 * @expo/ui, whose universal Picker has no segmented look on SDK 58.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  /** Read out for the group, e.g. "Pick a game". */
  label: string;
}) {
  const c = useTheme();
  return (
    <View accessibilityRole="tablist" accessibilityLabel={label} style={[styles.strip, { borderColor: c.ink }]}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={({ pressed }) => [
              styles.segment,
              i > 0 && { borderLeftWidth: Border.width, borderLeftColor: c.ink },
              { backgroundColor: on ? c.selected : pressed ? c.soft : c.surface },
            ]}>
            <Text numberOfLines={1} style={[styles.label, { color: on ? c.onSelected : c.ink }]}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { flexDirection: 'row', borderWidth: Border.width, borderRadius: Border.radius, overflow: 'hidden' },
  segment: { flex: 1, minHeight: 44, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: Fonts.bold, fontSize: 14, lineHeight: 18 },
});
