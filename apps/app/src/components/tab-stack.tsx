import { Stack } from 'expo-router';

import { Colors, Fonts } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

/**
 * One tab's stack (T-0552): the tab's root screen (no header; `Screen`
 * draws its own top) and the pages that open inside the tab, so the tab
 * bar and the now-playing bar stay. `item/[code]` is a shared route: each
 * tab declares it, and in-app navigation keeps the current tab.
 */
export function TabStack({ root }: { root: string }) {
  const c = Colors[useColorScheme() === 'dark' ? 'dark' : 'light'];
  return (
    <Stack
      screenOptions={{
        headerTitleStyle: { fontFamily: Fonts.bold },
        headerBackButtonDisplayMode: 'minimal',
        contentStyle: { backgroundColor: c.bg },
      }}>
      <Stack.Screen name={root} options={{ headerShown: false }} />
      <Stack.Screen name="item/[code]" options={{ title: '' }} />
    </Stack>
  );
}
