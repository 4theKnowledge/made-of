import type { ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-screens/experimental';

type Edge = 'top' | 'bottom' | 'left' | 'right';

/**
 * Keeps a screen's content clear of the system and navigation chrome on
 * the given edges (all four by default), using the platform's own safe
 * area for this exact view (T-0552):
 * - top: the status bar, or the stack header where it overlaps (iOS 26's
 *   headers are translucent and content runs under them);
 * - bottom: the tab bar (and its iOS 26 accessory), plus the home
 *   indicator or Android's navigation bar.
 * Right on a tab root, a page pushed in a tab's stack, or a screen with no
 * tab bar. The tabs opt out of NativeTabs' automatic insets, so every
 * screen in them wraps its body in this (the shared `Screen` frame does).
 * Scroll views inside should use contentInsetAdjustmentBehavior="never" so
 * iOS doesn't add the same insets again.
 */
export function SafeArea({
  children,
  style,
  edges = ['top', 'bottom', 'left', 'right'],
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  edges?: Edge[];
}) {
  return (
    <SafeAreaView
      edges={{ top: edges.includes('top'), bottom: edges.includes('bottom'), left: edges.includes('left'), right: edges.includes('right') }}
      insetType="all"
      style={[styles.fill, style]}>
      {children}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
