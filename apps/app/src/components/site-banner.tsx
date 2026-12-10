import { useFocusEffect } from 'expo-router';
import { useCallback, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Border, Fonts } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { api, type ActiveBanner } from '@/lib/api';
import { deviceStore } from '@/lib/device-store';

/**
 * The web's site banner (SiteBanner.tsx): the one live banner admins set in
 * /admin/banners, if any, at the top of the page. Audience filtering is the
 * server's. A dismissible banner stays dismissed on this device. Shown on
 * the tab roots and item pages; like the web, not on the games.
 *
 * One fetch serves every screen; it's re-read when a screen comes into view
 * after a few minutes, and on pull-to-refresh (`refreshBanner`).
 */
const DISMISS_PREFIX = 'site-banner-dismissed:';
const STALE_MS = 5 * 60 * 1000;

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
  useFocusEffect(
    useCallback(() => {
      if (Date.now() - fetchedAt > STALE_MS) void refreshBanner();
    }, []),
  );
  if (!b || dismissed === b.id || (b.dismissible && deviceStore.get(DISMISS_PREFIX + b.id))) return null;
  const tone = TONES[b.severity];
  const ink = tone.ink ?? c.ink;
  return (
    <View
      role="status"
      accessibilityLiveRegion="polite"
      style={[styles.banner, { backgroundColor: tone[scheme], borderColor: b.severity === 'critical' ? '#7A2318' : c.ink }]}>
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
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: Border.width, borderRadius: Border.radius, paddingVertical: 10, paddingLeft: 14, paddingRight: 6 },
  body: { flex: 1, fontSize: 14, lineHeight: 20 },
  x: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
