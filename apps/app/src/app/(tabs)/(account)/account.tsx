import Constants from 'expo-constants';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, TextInput, View } from 'react-native';

import { Card } from '@/components/card';
import { Btn, FeedbackSheet } from '@/components/feedback-sheet';
import { LatencyCheck } from '@/components/latency-check';
import { Screen } from '@/components/screen';
import { refreshBanner, SiteBanner } from '@/components/site-banner';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, apiBase, ApiError, type NotificationPref } from '@/lib/api';
import { haptic, HAPTIC_EVENTS, hapticsSupported, type HapticEvent } from '@/lib/haptics';
import { reloadSettings, setSetting, useSetting } from '@/lib/settings';
import { refreshSession, useSession } from '@/lib/session';
import { openWeb } from '@/lib/site';
import { useFetch } from '@/lib/use-fetch';
import { SignedInAccount } from '@/screens/account/signed-in';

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
  scrub: 'Explore: letter index',
  pick: 'Combine: sound choice',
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

/** The web footer's pages, opened in the in-app browser. */
const SITE_PAGES: { label: string; path: string; detail: string }[] = [
  { label: 'About', path: '/about', detail: 'What Made Of is and who makes it.' },
  { label: 'Method', path: '/method', detail: 'How links are researched and sourced.' },
  { label: 'Changelog', path: '/changelog', detail: 'What’s new.' },
  { label: 'Pricing', path: '/pricing', detail: 'Free for everyone. Sponsor a section.' },
  { label: 'Privacy', path: '/privacy', detail: 'What we collect and why.' },
  { label: 'Terms', path: '/terms', detail: 'The rules for using Made Of.' },
];

/**
 * Account (the web's /account, plus the footer's links and the app's device
 * settings). Signed in: details, display name, notifications, stats and
 * manage, as on the web. Signed out: what signing in is for; the sign-in
 * itself arrives with mobile auth (runbook Phase 3), and development builds
 * get the web's Dev sign in meanwhile.
 */
export default function AccountScreen() {
  const c = useTheme();
  const session = useSession();
  const user = session.user;
  const [health, setHealth] = useState<Health>({ state: 'checking' });
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState(false);
  // The signed-in player's own data; nothing is fetched while signed out.
  const stats = useFetch(() => (user ? api.accountStats() : Promise.resolve(null)), [user?.id ?? null]);
  const prefsFetch = useFetch(() => (user ? api.notifications() : Promise.resolve(null)), [user?.id ?? null]);
  const [prefsOverride, setPrefs] = useState<{ user: string; prefs: NotificationPref[] } | null>(null);
  const prefs = user && prefsOverride?.user === user.id ? prefsOverride.prefs : prefsFetch.data;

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
    stats.retry();
    prefsFetch.retry();
    setPrefs(null);
    setHealth({ state: 'checking' });
    const [h] = await Promise.all([checkHealth(), refreshSession(), refreshBanner()]);
    setHealth(h);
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
      <SiteBanner />
      <View style={{ gap: 6 }}>
        <Text variant="kicker">Account</Text>
        <Text variant="title">{user ? 'Your account' : 'Account'}</Text>
      </View>
      {user ? (
        <SignedInAccount
          user={user}
          stats={stats}
          prefs={prefs}
          onPrefs={(p) => setPrefs({ user: user.id, prefs: p })}
        />
      ) : session.status === 'loading' ? null : (
        <SignedOut error={session.status === 'error'} />
      )}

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

      <Section title="Made Of" note="Free for everyone. No ads.">
        <Card style={styles.group}>
          <ActionRow first label="Send feedback" detail="Suggest an item or a recipe, or tell us what looks wrong." onPress={() => setFeedback(true)} />
          {SITE_PAGES.map((p) => (
            <ActionRow key={p.path} label={p.label} detail={p.detail} onPress={() => openWeb(p.path)} />
          ))}
        </Card>
      </Section>
      <FeedbackSheet open={feedback} onDismiss={() => setFeedback(false)} />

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

/** Signed out: the web sign-in page's pitch; development builds can sign in with the web's dev route. */
function SignedOut({ error }: { error: boolean }) {
  return (
    <Card>
      <Text variant="heading">No password. Just an email.</Text>
      <Text variant="muted">
        Signing in lets you save your Combine collection, personal bests and pinned items across devices. Sign-in comes to the app
        soon; until then everything you play is kept on this device.
      </Text>
      {error && (
        <Text variant="muted" style={{ fontSize: 13 }}>
          Couldn’t check whether you’re signed in. Pull to try again.
        </Text>
      )}
      {__DEV__ && <DevSignIn />}
    </Card>
  );
}

/**
 * Development only (the server route 404s in production, and `__DEV__`
 * strips this from release builds): the web's keyless "Dev sign in", so the
 * signed-in screens can be tried before mobile auth lands. The session
 * cookie comes back through the dev proxy into the app's cookie jar.
 */
function DevSignIn() {
  const c = useTheme();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setError(null);
    try {
      await api.devSignIn(email.trim());
      await refreshSession();
    } catch (e) {
      setError((e instanceof ApiError && e.serverMessage) || 'Dev sign-in failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      <Text variant="kicker" style={{ color: c.warn }}>
        Development
      </Text>
      <TextInput
        value={email}
        onChangeText={setEmail}
        placeholder="Email"
        placeholderTextColor={c.muted}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        accessibilityLabel="Email for dev sign in"
        style={[styles.input, { borderColor: c.ink, color: c.ink, backgroundColor: c.surface }]}
      />
      <View style={{ alignSelf: 'flex-start' }}>
        <Btn label={busy ? 'Signing in…' : 'Dev sign in'} onPress={go} disabled={busy || !email.trim()} />
      </View>
      {error && <Text style={{ color: c.bad, fontSize: 13 }}>{error}</Text>}
    </View>
  );
}

function ActionRow({
  label,
  detail,
  onPress,
  disabled,
  first,
}: {
  label: string;
  detail: string;
  onPress: () => void;
  disabled?: boolean;
  first?: boolean;
}) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityHint={detail}
      style={({ pressed }) => [styles.row, first && styles.first, { borderColor: c.line, backgroundColor: pressed ? c.soft : 'transparent' }]}>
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
  input: { borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 12, minHeight: 44, fontSize: 15, fontFamily: Fonts.body },
});
