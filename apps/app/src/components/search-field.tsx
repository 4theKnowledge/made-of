import type { Ref } from 'react';
import { Pressable, StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { Text } from '@/components/text';
import { Border, Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** The web Explore page's search placeholder. */
export const SEARCH_PLACEHOLDER = 'Explore anything — type a name…';

/**
 * The item search field: magnifier, ink border, 48pt. Explore uses it as
 * the real input; Play shows the same frame as a button (`onPress`) that
 * lands in Explore with the input focused, so it reads as one field.
 */
export function SearchField({
  ref,
  onPress,
  ...input
}: TextInputProps & { ref?: Ref<TextInputInstance>; onPress?: () => void }) {
  const c = useTheme();
  const frame = [styles.frame, { borderColor: c.ink, backgroundColor: c.surface }];
  const icon = (
    <Svg width={20} height={20} viewBox="0 0 24 24" aria-hidden>
      <Circle cx={10.5} cy={10.5} r={6.5} fill="none" stroke={c.muted} strokeWidth={2} />
      <Path d="m15.5 15.5 5 5" stroke={c.muted} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="search"
        accessibilityLabel="Search items"
        style={({ pressed }) => [...frame, pressed && { backgroundColor: c.soft }]}>
        {icon}
        <Text numberOfLines={1} style={[styles.text, { color: c.muted }]}>
          {input.placeholder ?? SEARCH_PLACEHOLDER}
        </Text>
      </Pressable>
    );
  }
  return (
    <View style={frame}>
      {icon}
      <TextInput
        ref={ref}
        placeholder={SEARCH_PLACEHOLDER}
        placeholderTextColor={c.muted}
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
        returnKeyType="search"
        accessibilityLabel="Search items"
        {...input}
        style={[styles.text, styles.input, { color: c.ink }, input.style]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: Border.width,
    borderRadius: Border.radius,
    paddingHorizontal: 14,
    minHeight: 48,
  },
  text: { flex: 1, fontSize: 16, fontFamily: Fonts.body },
  input: { alignSelf: 'stretch', minHeight: 46, outlineStyle: 'none' } as object,
});
