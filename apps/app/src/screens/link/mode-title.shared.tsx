import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Text } from '@/components/text';
import { Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** The title with its chevron: the native menu's trigger, or a button in the web harness. */
export function TitleLabel({ title, onPress }: { title: string; onPress?: () => void }) {
  const c = useTheme();
  const body = (
    <>
      <Text style={{ fontFamily: Fonts.bold, fontSize: 17, color: c.ink }} numberOfLines={1}>
        {title}
      </Text>
      <Svg width={12} height={12} viewBox="0 0 24 24" fill="none" aria-hidden>
        <Path d="M6 9l6 6 6-6" stroke={c.muted} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </>
  );
  // In the native menu the trigger is the menu's own view, labelled there.
  if (!onPress) return <View style={styles.label}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}. Change mode`}
      hitSlop={8}
      style={({ pressed }) => [styles.label, { opacity: pressed ? 0.6 : 1 }]}>
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  label: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44 },
});
