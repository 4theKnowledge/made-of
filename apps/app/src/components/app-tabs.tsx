import { router } from 'expo-router';
import { Tabs, TabList, TabSlot, TabTrigger, type TabListProps, type TabTriggerSlotProps } from 'expo-router/ui';
import { useEffect, useState, type ComponentProps } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { reportTabBarHeight } from '@/components/now-playing-bar';
import { Text } from '@/components/text';
import { Fonts, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { haptic } from '@/lib/haptics';

/**
 * The tab bar, drawn by the app (T-0639), not the system's: on iOS 26 the
 * system bar is a floating glass pill that only takes colours and icons,
 * and it read as the App Store rather than Made Of. This one is the web
 * header's nav turned into a bottom bar: a full-width strip on the raised
 * surface colour with no rule on top (T-0702), our own line icons, Chivo labels, and
 * the current tab's icon on an ink pill.
 *
 * Content stops above the bar (it's opaque), so pages inside the tabs get
 * no bottom safe area of their own; the bar pads itself for the home
 * indicator or Android's navigation bar. It reports its height for the
 * now-playing bar, which sits on top of it.
 */
export default function AppTabs() {
  return (
    <Tabs style={styles.fill}>
      <TabSlot style={styles.fill} />
      <TabList asChild>
        <Bar>
          <TabTrigger name="(play)" href="/" asChild>
            <TabButton icon="play" label="Play" />
          </TabTrigger>
          <TabTrigger name="(explore)" href="/explore" asChild>
            <TabButton icon="explore" label="Explore" />
          </TabTrigger>
          <TabTrigger name="(leaderboard)" href="/leaderboard" asChild>
            <TabButton icon="leaderboard" label="Leaderboard" />
          </TabTrigger>
          <TabTrigger name="(account)" href="/account" asChild>
            <TabButton icon="account" label="Account" />
          </TabTrigger>
        </Bar>
      </TabList>
    </Tabs>
  );
}

/** Android lifts the window for the keyboard; the bar steps aside rather than riding on top of it. */
function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setUp(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return up;
}

function Bar(props: TabListProps) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardUp();
  useEffect(() => {
    if (keyboardUp) reportTabBarHeight(0);
  }, [keyboardUp]);
  return (
    <View
      {...props}
      accessibilityRole="tablist"
      onLayout={(e) => !keyboardUp && reportTabBarHeight(Math.round(e.nativeEvent.layout.height))}
      style={[
        styles.bar,
        { backgroundColor: c.surface, paddingBottom: Math.max(insets.bottom, Spacing.two) },
        // Hidden, not unmounted: the tabs read their routes from these triggers.
        keyboardUp && styles.hidden,
      ]}>
      <View style={styles.inner}>{props.children}</View>
    </View>
  );
}

type TabButtonProps = Omit<TabTriggerSlotProps, 'ref'> &
  Pick<ComponentProps<typeof Pressable>, 'ref'> & { icon: TabIcon; label: string };

function TabButton({ icon, label, isFocused, onPress, ...props }: TabButtonProps) {
  const c = useTheme();
  return (
    <Pressable
      {...props}
      onPress={(e) => {
        if (isFocused) {
          // Tapping the tab you're on goes back to its first page, as system tab bars do.
          if (router.canDismiss()) router.dismissAll();
          return;
        }
        haptic('pick');
        onPress?.(e);
      }}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!isFocused }}
      style={styles.tab}>
      {({ pressed }) => (
        <>
          <View style={[styles.pill, isFocused ? { backgroundColor: c.ink } : pressed ? { backgroundColor: c.soft } : null]}>
            <Glyph icon={icon} color={isFocused ? c.bg : c.ink} />
          </View>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
            style={[styles.label, { color: isFocused ? c.ink : c.muted, fontFamily: isFocused ? Fonts.bold : Fonts.medium }]}>
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

type TabIcon = 'play' | 'explore' | 'leaderboard' | 'account';

/** 24-unit line icons, drawn like the Combine helper icons (2-unit round strokes). */
const ICON: Record<TabIcon, string> = {
  // Two tiles and a plus: the app's Combine glyph.
  play: 'M3 6h7v7H3zM14 6h7v7h-7zM12 16v5M9.5 18.5h5',
  explore: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 20 20',
  // A podium.
  leaderboard: 'M9 20V9h6v11M3 20v-7h6M15 20v-5h6v5M2 20h20M12 3.5l.9 1.8 2 .3-1.4 1.4.3 2L12 8l-1.8 1 .3-2-1.4-1.4 2-.3z',
  account: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20.5c.8-3.6 3.8-6 7.5-6s6.7 2.4 7.5 6',
};

function Glyph({ icon, color }: { icon: TabIcon; color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <Path d={ICON[icon]} />
    </Svg>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
  // No top rule (T-0702): the raised surface fill is the edge; an ink
  // rule read as a bright stripe in dark mode.
  bar: { paddingTop: Spacing.two, alignItems: 'center' },
  inner: { width: '100%', maxWidth: MaxContentWidth, flexDirection: 'row', paddingHorizontal: Spacing.two },
  tab: { flex: 1, alignItems: 'center', gap: Spacing.one, minHeight: 48 },
  pill: { width: 52, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 11.5, lineHeight: 14 },
});
