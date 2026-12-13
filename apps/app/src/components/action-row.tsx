import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { Text } from '@/components/text';
import { Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * A grouped list of tappable rows (Account's Settings and More, the admin
 * hub): one card, hairlines between rows, the label in the accent colour
 * with a muted detail under it, and a › at the end. `tone="bad"` colours
 * the label for a destructive row (Delete account, T-0703).
 */
export function ActionGroup({ children }: { children: ReactNode }) {
  return <Card style={styles.group}>{children}</Card>;
}

export function ActionRow({
  label,
  detail,
  onPress,
  disabled,
  first,
  tone,
}: {
  label: string;
  detail: string;
  onPress: () => void;
  disabled?: boolean;
  first?: boolean;
  tone?: 'bad';
}) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityHint={detail}
      style={({ pressed }) => [styles.row, first && styles.first, { borderColor: c.line, backgroundColor: pressed ? c.soft : 'transparent' }]}>
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: disabled ? c.muted : tone === 'bad' ? c.bad : c.accent }]}>{label}</Text>
        <Text variant="muted">{detail}</Text>
      </View>
      <Text style={{ fontFamily: Fonts.bold, color: disabled ? c.line : c.muted }} aria-hidden>
        ›
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  group: { paddingVertical: 0, paddingHorizontal: 0, gap: 0, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    minHeight: 64,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.five,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  first: { borderTopWidth: 0 },
  // flexBasis 0 and minWidth 0, so the text wraps at the row's width even
  // in a native sheet that lays out before it knows its width (T-0732).
  rowText: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, gap: Spacing.half },
  rowLabel: { fontFamily: Fonts.bold, fontSize: 16, lineHeight: 22 },
});
