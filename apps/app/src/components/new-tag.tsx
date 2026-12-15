import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * "New" on an item that went live in the last 14 days (T-0795; the server
 * decides, `isNew`). A small accent outline pill beside a name, in Explore
 * and search only: never in Combine, where it would hint at recent content.
 * Screen readers hear "new" through the row's label, not this.
 */
export function NewTag() {
  const c = useTheme();
  return (
    <View style={[styles.tag, { borderColor: c.accent }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text style={[styles.text, { color: c.accent }]}>New</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 1 },
  text: { fontFamily: Fonts.mono, fontSize: 10.5, lineHeight: 14, textTransform: 'uppercase', letterSpacing: 0.5 },
});
