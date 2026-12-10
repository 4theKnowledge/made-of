import Constants from 'expo-constants';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { Card } from '@/components/card';
import { LatencyCheck } from '@/components/latency-check';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { apiBase } from '@/lib/api';
import { haptic, HAPTIC_EVENTS, hapticsSupported, type HapticEvent } from '@/lib/haptics';
import { reloadSettings, setSetting, useSetting } from '@/lib/settings';

/** What each event is called in the "Try haptics" row. */
const EVENT_LABEL: Record<HapticEvent, string> = {
  move: 'Link: a move',
  wrong: 'Link: a wrong move',
  solved: 'Link: solved',
  hint: 'Link: a hint',
  pickup: 'Combine: pick up',
  drop: 'Combine: drop',
  made: 'Combine: made something',
  discovery: 'Combine: a new discovery',
  chain: 'Combine: a chain',
  mission: 'Combine: mission complete',
  levelUp: 'Combine: level up',
  mistake: 'Combine: a mistake',
  crumble: 'Combine: a crumble',
  lifeLost: 'Combine: a life lost',
};

type Health = { state: 'checking' } | { state: 'ok'; ms: number } | { state: 'error'; status: number } | { state: 'down' };

/** One /api/health round trip: is the server reachable from here, and how fast. */
async function checkHealth(): Promise<Health> {
  const t0 = performance.now();
  try {
    const res = await fetch(`${apiBase()}/api/health?t=${Date.now()}`, { cache: 'no-store' });
    await res.text();
    return res.ok ? { state: 'ok', ms: Math.round(performance.now() - t0) } : { state: 'error', status: res.status };
  } catch {
    return { state: 'down' };
  }
}

export default function AccountScreen() {
  const c = useTheme();
  const [health, setHealth] = useState<Health>({ state: 'checking' });
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let live = true;
    checkHealth().then((h) => live && setHealth(h));
    return () => {
      live = false;
    };
  }, []);

  /** Pull-to-refresh: everything the tab shows. Sign-in will reload the account here too. */
  async function refresh() {
    setRefreshing(true);
    reloadSettings();
    setHealth({ state: 'checking' });
    setHealth(await checkHealth());
    setRefreshing(false);
  }

  const [haptics, setHaptics] = useSetting('haptics');
  const [sound, setSound] = useSetting('sound');
  const [next, setNext] = useState(0);

  function tryHaptics() {
    const event = HAPTIC_EVENTS[next];
    if (event === 'chain') {
      // Show the rise: three steps, spaced past the chain's debounce.
      [1, 2, 3].forEach((step, i) => setTimeout(() => haptic('chain', step), i * 160));
    } else {
      haptic(event);
    }
    setNext((next + 1) % HAPTIC_EVENTS.length);
  }

  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      <Text variant="title">Account</Text>
      <Card>
        <Text variant="heading">Play first, sign in when it helps</Text>
        <Text variant="muted">
          Sign-in arrives with mobile auth (runbook Phase 3). Until then the app is a preview: browse freely,
          nothing is saved.
        </Text>
      </Card>

      <Section title="Settings" note="Saved on this device.">
        <Card style={styles.group}>
          <SwitchRow
            first
            label="Haptics"
            detail={hapticsSupported ? 'Taps and buzzes as you play.' : 'Taps and buzzes as you play, on phones.'}
            value={haptics}
            onChange={(on) => {
              setHaptics(on);
              if (on) haptic('move');
            }}
          />
          <SwitchRow label="Sound" detail="Sound effects in games." value={sound} onChange={setSound} />
          <ActionRow
            label="Try haptics"
            detail={
              !hapticsSupported
                ? 'Phones only.'
                : haptics
                  ? `Next: ${EVENT_LABEL[HAPTIC_EVENTS[next]]}`
                  : 'Haptics are off.'
            }
            onPress={tryHaptics}
            disabled={!hapticsSupported || !haptics}
          />
          <ActionRow
            label="Show the welcome again"
            detail="The cards from your first launch."
            onPress={() => setSetting('welcomeSeen', false)}
          />
        </Card>
      </Section>

      <Card>
        <Text variant="kicker">This build</Text>
        <Text variant="mono">App {Constants.expoConfig?.version ?? '?'}</Text>
        <Text variant="mono">API {apiBase() || 'same origin (web proxy)'}</Text>
        <Text variant="mono" style={{ color: health.state === 'ok' ? c.good : health.state === 'checking' ? c.muted : c.bad }}>
          Server{' '}
          {health.state === 'checking'
            ? 'checking…'
            : health.state === 'ok'
              ? `reachable · ${health.ms} ms`
              : health.state === 'error'
                ? `answered ${health.status}`
                : 'not reachable'}
        </Text>
      </Card>

      <Section title="Diagnostics">
        <LatencyCheck />
      </Section>
    </Screen>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text variant="heading" accessibilityRole="header">
          {title}
        </Text>
        {note && <Text variant="muted">{note}</Text>}
      </View>
      {children}
    </View>
  );
}

function SwitchRow({
  first,
  label,
  detail,
  value,
  onChange,
}: {
  first?: boolean;
  label: string;
  detail: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  const c = useTheme();
  return (
    <View style={[styles.row, first && styles.first, { borderColor: c.line }]}>
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text variant="muted">{detail}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        accessibilityLabel={label}
        trackColor={{ false: c.line, true: c.accent }}
        // White thumb in both themes, as the system switch draws it.
        thumbColor="#FFFFFF"
        ios_backgroundColor={c.line}
        // react-native-web: the thumb colour when on.
        {...({ activeThumbColor: '#FFFFFF' } as object)}
      />
    </View>
  );
}

function ActionRow({
  label,
  detail,
  onPress,
  disabled,
}: {
  label: string;
  detail: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityHint={detail}
      style={({ pressed }) => [styles.row, { borderColor: c.line, backgroundColor: pressed ? c.soft : 'transparent' }]}>
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: disabled ? c.muted : c.accent }]}>{label}</Text>
        <Text variant="muted">{detail}</Text>
      </View>
      <Text style={{ fontFamily: Fonts.bold, color: disabled ? c.line : c.muted }} aria-hidden>
        ›
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.three },
  sectionHead: { gap: Spacing.half },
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
  rowText: { flex: 1, gap: Spacing.half },
  rowLabel: { fontFamily: Fonts.bold, fontSize: 16, lineHeight: 22 },
});
