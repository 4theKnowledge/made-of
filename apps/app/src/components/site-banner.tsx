import { usePathname } from 'expo-router';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/text';
import { Border, Fonts } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { useUpdateBannerShown } from '@/components/update-banner';
import { api, type ActiveBanner } from '@/lib/api';
import { deviceStore } from '@/lib/device-store';

/**
 * The web's site banner (SiteBanner.tsx): the one live banner admins set in
 * /admin/banners, if any. Audience filtering is the server's. Like the web
 * (T-0593, C71), it's one static strip pinned at the top of the app, drawn
 * once by the root layout under the status bar, on every screen except
 * Combine's (the web suppresses it on /combine, whose board needs the
 * height). It isn't a toast: it doesn't hide itself and doesn't float over
 * content; the screens sit below it. A dismissible banner has × and stays
 * dismissed on this device; the others have no ×.
 *
 * One fetch serves the app; it's re-read after a few minutes when the route
 * changes or the app comes back to the foreground, and on any screen's
 * pull-to-refresh (`refreshBanner`).
 */
const DISMISS_PREFIX = 'site-banner-dismissed:';
const STALE_MS = 5 * 60 * 1000;
/** Routes the banner stays off, as the web's SUPPRESS_PREFIXES. */
const SUPPRESS_PREFIXES = ['/combine'];

let banner: ActiveBanner | null = null;
let fetchedAt = 0;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function refreshBanner(): Promise<void> {
  inflight ??= api
    .banner()
    .then(
      (b) => {
        banner = b;
        fetchedAt = Date.now();
        for (const l of listeners) l();
      },
      () => undefined, // silent: the banner is a nice-to-have
    )
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

const TONES = {
  info: { light: '#E6F0FB', dark: '#192634', ink: null },
  warn: { light: '#F5EDD9', dark: '#342E1C', ink: null },
  critical: { light: '#C0392B', dark: '#C0392B', ink: '#FFFFFF' },
} as const;

export function SiteBanner() {
  const c = useTheme();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const b = useSyncExternalStore(subscribe, () => banner, () => null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  // One strip at a time: the update banner goes first (T-0837).
  const updateShown = useUpdateBannerShown();
  const suppressed = SUPPRESS_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));
  useEffect(() => {
    if (Date.now() - fetchedAt > STALE_MS) void refreshBanner();
  }, [pathname]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && Date.now() - fetchedAt > STALE_MS) void refreshBanner();
    });
    return () => sub.remove();
  }, []);
  if (updateShown || suppressed || !b || dismissed === b.id || (b.dismissible && deviceStore.get(DISMISS_PREFIX + b.id))) return null;
  const tone = TONES[b.severity];
  const ink = tone.ink ?? c.ink;
  return (
    <View
      role="status"
      accessibilityLiveRegion="polite"
      testID="site-banner"
      style={[
        styles.banner,
        {
          paddingTop: insets.top + 10,
          paddingLeft: insets.left + 16,
          paddingRight: insets.right + 6,
          backgroundColor: tone[scheme],
          borderColor: b.severity === 'critical' ? '#7A2318' : c.ink,
        },
      ]}>
      <Text style={[styles.body, { color: ink }]}>{b.body}</Text>
      {b.dismissible && (
        <Pressable
          onPress={() => {
            deviceStore.set(DISMISS_PREFIX + b.id, '1');
            setDismissed(b.id);
          }}
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          hitSlop={8}
          style={styles.x}>
          <Text style={{ color: ink, fontSize: 20, lineHeight: 22, fontFamily: Fonts.body, opacity: 0.75 }}>×</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // The web's .sitebanner: a full-width strip with an ink rule under it.
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: Border.width, paddingBottom: 10 },
  body: { flex: 1, fontSize: 14, lineHeight: 20 },
  // A 44pt target that doesn't make the strip taller than its text.
  x: { minWidth: 44, minHeight: 44, marginVertical: -12, alignItems: 'center', justifyContent: 'center' },
});
