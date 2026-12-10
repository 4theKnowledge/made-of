import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { SafeArea } from '@/components/safe-area';
import { TabBarProbe, useNowPlayingInset } from '@/components/now-playing-bar';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * Scrolling page body: theme background, safe areas, centred column.
 * Pass `onRefresh` for pull-to-refresh (native; a no-op on web).
 * Keeps content clear of the now-playing bar, and on a tab reports where
 * the tab bar is so the bar can sit on it.
 */
export function Screen({
  children,
  scroll = true,
  onRefresh,
  refreshing = false,
}: {
  children: ReactNode;
  scroll?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const c = useTheme();
  const body = <View style={styles.column}>{children}</View>;
  const dock = useNowPlayingInset();
  const content = dock ? [styles.content, { paddingBottom: CONTENT_BOTTOM + dock }] : styles.content;
  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <SafeArea>
        {scroll ? (
          <ScrollView
            contentContainerStyle={content}
            // The insets are SafeArea's; don't let iOS add them again.
            contentInsetAdjustmentBehavior="never"
            keyboardShouldPersistTaps="handled"
            refreshControl={
              onRefresh ? (
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  tintColor={c.muted}
                  colors={[c.accent]}
                  progressBackgroundColor={c.surface}
                />
              ) : undefined
            }>
            {body}
          </ScrollView>
        ) : (
          <View style={[styles.fill, content]}>{body}</View>
        )}
      </SafeArea>
      <TabBarProbe />
    </View>
  );
}

const CONTENT_BOTTOM = Spacing.six;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: Spacing.four, paddingBottom: CONTENT_BOTTOM, alignItems: 'center' },
  column: { width: '100%', maxWidth: MaxContentWidth, gap: Spacing.five },
});
