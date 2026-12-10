import { Tabs, TabList, TabSlot, TabTrigger, type TabListProps, type TabTriggerSlotProps } from 'expo-router/ui';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Border, Fonts, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Web: the site's header row (brand on the left, modes as nav). */
export default function AppTabs() {
  return (
    <Tabs>
      <TabList asChild>
        <Header>
          <TabTrigger name="(play)" href="/" asChild>
            <NavButton>Play</NavButton>
          </TabTrigger>
          <TabTrigger name="(explore)" href="/explore" asChild>
            <NavButton>Explore</NavButton>
          </TabTrigger>
          <TabTrigger name="(leaderboard)" href="/leaderboard" asChild>
            <NavButton>Leaderboard</NavButton>
          </TabTrigger>
          <TabTrigger name="(account)" href="/account" asChild>
            <NavButton>Account</NavButton>
          </TabTrigger>
        </Header>
      </TabList>
      <TabSlot style={{ flex: 1 }} />
    </Tabs>
  );
}

type NavButtonProps = Omit<TabTriggerSlotProps, 'ref'> & Pick<ComponentProps<typeof Pressable>, 'ref'>;

function NavButton({ children, isFocused, ...props }: NavButtonProps) {
  const c = useTheme();
  return (
    <Pressable
      {...props}
      style={({ pressed }) => [
        styles.nav,
        isFocused && { backgroundColor: c.ink },
        !isFocused && pressed && { backgroundColor: c.soft },
      ]}>
      <Text style={{ fontFamily: Fonts.medium, fontSize: 14, color: isFocused ? c.bg : c.ink }}>{children}</Text>
    </Pressable>
  );
}

function Header(props: TabListProps) {
  const c = useTheme();
  return (
    <View {...props} style={[styles.bar, { backgroundColor: c.bg, borderBottomColor: c.line }]}>
      <View style={styles.inner}>
        <Text style={styles.brand}>Made Of</Text>
        <View style={styles.links}>{props.children}</View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderBottomWidth: 1, paddingHorizontal: Spacing.four, paddingVertical: Spacing.three, alignItems: 'center' },
  inner: { width: '100%', maxWidth: MaxContentWidth, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: Spacing.three },
  brand: { fontFamily: Fonts.heavy, fontSize: 26, letterSpacing: -0.5, marginRight: 'auto' },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.one },
  nav: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: Border.radius },
});
