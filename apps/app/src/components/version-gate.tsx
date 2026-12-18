import { useEffect, useState } from 'react';
import { AppState, Linking, Platform, StyleSheet, View } from 'react-native';
import Constants from 'expo-constants';

import { Text } from '@/components/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { lookForUpdate } from '@/lib/update-ready';
import { checkVersion, type GateVerdict } from '@/lib/version-gate';
import { Button } from '@/screens/link/parts';

/** Resume checks no more often than this. */
const RESUME_GAP_MS = 30_000;

/** The store page for this build, from app.json `extra.storeUrl.{ios,android}` once the app is listed. */
function storeUrl(): string | null {
  const urls = (Constants.expoConfig?.extra as { storeUrl?: Partial<Record<string, string>> } | undefined)?.storeUrl;
  return urls?.[Platform.OS] ?? null;
}

/**
 * The version gate (T-0578): checks `/api/version` at launch and whenever
 * the app comes back to the foreground. A build older than the server's
 * `minAppVersion` gets a blocking screen over everything; an engine
 * mismatch pulls an EAS Update (lib/version-gate.ts). Then it looks for
 * any other update, which the update banner offers (T-0837). Renders
 * nothing otherwise.
 */
export function VersionGate() {
  const [verdict, setVerdict] = useState<GateVerdict>('ok');

  useEffect(() => {
    let last = 0;
    const run = () => {
      last = Date.now();
      void checkVersion().then((v) => {
        setVerdict(v);
        if (v === 'ok') void lookForUpdate();
      });
    };
    run();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && Date.now() - last > RESUME_GAP_MS) run();
    });
    return () => sub.remove();
  }, []);

  if (verdict !== 'update-required') return null;
  return <UpdateRequired />;
}

function UpdateRequired() {
  const c = useTheme();
  const url = storeUrl();
  const store = Platform.OS === 'android' ? 'Google Play' : 'the App Store';
  return (
    <View
      style={[StyleSheet.absoluteFill, styles.wrap, { backgroundColor: c.bg }]}
      accessibilityViewIsModal
      importantForAccessibility="yes">
      <View style={styles.body}>
        <Text variant="kicker">Update needed</Text>
        <Text variant="title" accessibilityRole="header">
          Update Made Of
        </Text>
        <Text variant="muted">
          This version of Made Of is out of date. Update it from {store} to keep playing.
        </Text>
      </View>
      {url ? <Button label={`Open ${store}`} primary size="lg" onPress={() => void Linking.openURL(url)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { zIndex: 1000, justifyContent: 'center', padding: Spacing.five, gap: Spacing.five },
  body: { gap: Spacing.two },
});
