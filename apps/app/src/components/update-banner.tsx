import { usePathname } from 'expo-router';
import { useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/text';
import { Border, Fonts } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { restartNow, useUpdateReady } from '@/lib/update-ready';

/**
 * "Update ready · Restart" (T-0837): once an EAS Update has downloaded
 * (lib/update-ready.ts), a strip in the site banner's place, under the
 * status bar, offers a restart into it. Never over a game in play: Combine
 * and Forge keep it off until the player leaves them, as Combine keeps the
 * site banner off. × hides it until the next launch, which runs the update
 * anyway. While it shows, the site banner waits (one strip at a time).
 */
const SUPPRESS_PREFIXES = ['/combine', '/match'];

/** The info tone of the site banner. */
const TONE = { light: '#E6F0FB', dark: '#192634' } as const;

let hidden = false;
const listeners = new Set<() => void>();
function hide() {
  hidden = true;
  for (const l of listeners) l();
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Whether the update strip is on screen now (the site banner waits while it is). */
export function useUpdateBannerShown(): boolean {
  const ready = useUpdateReady();
  const gone = useSyncExternalStore(subscribe, () => hidden, () => false);
  const pathname = usePathname();
  const suppressed = SUPPRESS_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));
  return ready && !gone && !suppressed;
}

export function UpdateBanner() {
  const c = useTheme();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const insets = useSafeAreaInsets();
  if (!useUpdateBannerShown()) return null;
  return (
    <View
      role="status"
      accessibilityLiveRegion="polite"
      testID="update-banner"
      style={[
        styles.banner,
        {
          paddingTop: insets.top + 10,
          paddingLeft: insets.left + 16,
          paddingRight: insets.right + 6,
          backgroundColor: TONE[scheme],
          borderColor: c.ink,
        },
      ]}>
      <Text style={[styles.body, { color: c.ink }]}>
        <Text style={{ fontFamily: Fonts.bold, color: c.ink }}>Update ready.</Text> Restart to get the latest Made Of.
      </Text>
      <Pressable
        onPress={restartNow}
        accessibilityRole="button"
        accessibilityLabel="Restart to update"
        style={({ pressed }) => [styles.restart, { borderColor: c.ink, opacity: pressed ? 0.6 : 1 }]}>
        <Text style={{ fontFamily: Fonts.bold, fontSize: 14, color: c.ink }}>Restart</Text>
      </Pressable>
      <Pressable onPress={hide} accessibilityRole="button" accessibilityLabel="Not now" hitSlop={8} style={styles.x}>
        <Text style={{ color: c.ink, fontSize: 20, lineHeight: 22, fontFamily: Fonts.body, opacity: 0.75 }}>×</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // The site banner's strip (site-banner.tsx): full width, an ink rule under it.
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: Border.width, paddingBottom: 10 },
  body: { flex: 1, fontSize: 14, lineHeight: 20 },
  restart: { paddingHorizontal: 14, minHeight: 32, justifyContent: 'center', borderRadius: 6, borderWidth: Border.width },
  // A 44pt target that doesn't make the strip taller than its text.
  x: { minWidth: 44, minHeight: 44, marginVertical: -12, alignItems: 'center', justifyContent: 'center' },
});
