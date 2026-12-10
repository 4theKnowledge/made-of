import { StyleSheet, View, type ViewProps } from 'react-native';

import { Border, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** The web's mode card: surface, 1.5px ink border, square-ish corners. */
export function Card({ style, ...props }: ViewProps) {
  const c = useTheme();
  return <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.ink }, style]} {...props} />;
}

const styles = StyleSheet.create({
  card: { borderWidth: Border.width, borderRadius: Border.radius, padding: Spacing.five, gap: Spacing.two },
});
