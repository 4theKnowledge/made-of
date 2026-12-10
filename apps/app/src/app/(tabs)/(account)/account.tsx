import Constants from 'expo-constants';
import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Card } from '@/components/card';
import { Btn, FeedbackSheet } from '@/components/feedback-sheet';
import { LatencyCheck } from '@/components/latency-check';
import { Screen } from '@/components/screen';
import { refreshBanner, SiteBanner } from '@/components/site-banner';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, apiBase, ApiError, type NotificationPref } from '@/lib/api';
import { apiFetch } from '@/lib/cookies';
import { reloadSettings, setSetting } from '@/lib/settings';
import { forgetSession, refreshSession, useSession } from '@/lib/session';
import { openSignIn } from '@/lib/sign-in';
import { openWeb } from '@/lib/site';
import { useFetch } from '@/lib/use-fetch';
import { SignedInAccount } from '@/screens/account/signed-in';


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
 * manage, as on the web. Signed out: what signing in is for and the Sign in
 * button (the email-code sheet, T-0577); a guest with a silent account can
 * also reset everything. Development builds keep the web's Dev sign in.
 *
 * No Haptics or Sound rows (your call, 11 Dec 2026): Combine's ⋮ More keeps
 * both, and the system settings silence app haptics.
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

  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      <SiteBanner />
      <View style={{ gap: 6 }}>
        <Text variant="kicker">Account</Text>
        <Text variant="title" numberOfLines={1} accessibilityRole="header">
          {greeting(user)}
        </Text>
      </View>
      {user ? (
        <SignedInAccount
          user={user}
          stats={stats}
          prefs={prefs}
          onPrefs={(p) => setPrefs({ user: user.id, prefs: p })}
        />
      ) : session.status === 'loading' ? null : (
        <SignedOut error={session.status === 'error'} guest={session.guest} />
      )}

      <Section title="Settings" note="Saved on this device.">
        <Card style={styles.group}>
          <ActionRow
            first
            label="Show the welcome again"
            detail="The cards from your first launch."
            onPress={() => setSetting('welcomeSeen', false)}
          />
        </Card>
      </Section>

      <Section title="More" note="Free for everyone. No ads.">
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

/**
 * The heading under the ACCOUNT eyebrow (screen headings don't repeat their
 * eyebrow): "Hi there!" signed out or as a guest; signed in, "Hi, <first
 * name>", else the email's local part, capitalised. Never the full email.
 */
function greeting(user: { name?: string | null; email?: string | null } | null): string {
  if (!user) return 'Hi there!';
  const first = user.name?.trim().split(/\s+/)[0];
  const local = user.email?.split('@')[0]?.trim();
  const name = first || (local ? local.charAt(0).toUpperCase() + local.slice(1) : '');
  return name ? `Hi, ${name}` : 'Hi there!';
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

/**
 * Signed out: the web sign-in page's pitch and Sign in (the email-code sheet).
 * A guest playing on a silent account (T-0577) can also reset everything:
 * delete that account and its play, as Delete account does for a real one.
 * Development builds keep the web's Dev sign in.
 */
function SignedOut({ error, guest }: { error: boolean; guest: boolean }) {
  const c = useTheme();
  const [busy, setBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  async function reset() {
    if (!(await confirmReset())) return;
    setBusy(true);
    setResetError(null);
    try {
      await api.deleteAccount();
      forgetSession();
    } catch {
      setResetError('Could not reset. Try again later.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text variant="heading">No password. Just an email.</Text>
      <Text variant="muted">
        Signing in lets you save your Combine collection, personal bests and pinned items across devices.
        {guest ? ' Until then, what you play is kept for this phone.' : ''}
      </Text>
      {error && (
        <Text variant="muted" style={{ fontSize: 13 }}>
          Couldn’t check whether you’re signed in. Pull to try again.
        </Text>
      )}
      <View style={{ alignSelf: 'flex-start' }}>
        <Btn label="Sign in" primary onPress={() => openSignIn()} />
      </View>
      {guest && (
        <View style={{ gap: 6, marginTop: 8 }}>
          <View style={{ alignSelf: 'flex-start' }}>
            <Btn label={busy ? 'Resetting…' : 'Reset everything'} tone="bad" onPress={reset} disabled={busy} />
          </View>
          {resetError && <Text style={{ color: c.bad, fontSize: 13 }}>{resetError}</Text>}
        </View>
      )}
      {__DEV__ && <DevSignIn />}
    </Card>
  );
}

const RESET_BODY =
  'This deletes everything you’ve played on this phone: your collection, unfinished runs and settings saved to your guest account. Finished scores stay with nothing linking them to you. This can’t be undone.';

/** Ask before resetting: the system alert on phones, the browser's confirm on the web harness. */
function confirmReset(): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(globalThis.confirm?.(`Reset everything?\n\n${RESET_BODY}`) ?? false);
  return new Promise((resolve) =>
    Alert.alert(
      'Reset everything?',
      RESET_BODY,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Reset everything', style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );
}

type DevUser = { email: string; label: string; role: string };

/**
 * Development only (`__DEV__` strips this from release builds, and every
 * route it uses 404s in production): one tap per dev account. The list comes
 * from GET /api/dev/users, which needs the dev-login key; the dev proxy adds
 * it, so neither the key nor any email is in the bundle. The typed email
 * (the web's keyless "Dev sign in") folds under "Other email".
 */
function DevSignIn() {
  const c = useTheme();
  const users = useFetch(async () => {
    const res = await apiFetch(`${apiBase()}/api/dev/users`, { headers: { accept: 'application/json' } });
    if (!res.ok) return [] as DevUser[];
    return ((await res.json()) as { users: DevUser[] }).users;
  }, []);
  const [other, setOther] = useState(false);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function go(addr: string, key: string) {
    setBusy(key);
    setError(null);
    try {
      await api.devSignIn(addr.trim());
      await refreshSession();
    } catch (e) {
      setError((e instanceof ApiError && e.serverMessage) || 'Dev sign-in failed.');
    } finally {
      setBusy(null);
    }
  }
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      <Text variant="kicker" style={{ color: c.warn }}>
        Development
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(users.data ?? []).map((u) => (
          <Btn
            key={u.email}
            label={busy === u.email ? 'Signing in…' : `Sign in as ${u.label}`}
            onPress={() => go(u.email, u.email)}
            disabled={busy !== null}
          />
        ))}
      </View>
      {users.data && users.data.length === 0 && (
        <Text variant="muted" style={{ fontSize: 13 }}>
          No dev accounts: the dev proxy needs DEV_LOGIN_KEY in Metro’s env.
        </Text>
      )}
      <Pressable onPress={() => setOther(!other)} accessibilityRole="button" accessibilityState={{ expanded: other }} hitSlop={8}>
        <Text style={{ color: c.accent, fontFamily: Fonts.bold, fontSize: 14 }}>{other ? 'Other email ▴' : 'Other email ▾'}</Text>
      </Pressable>
      {other && (
        <>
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
            <Btn label={busy === 'typed' ? 'Signing in…' : 'Dev sign in'} onPress={() => go(email, 'typed')} disabled={busy !== null || !email.trim()} />
          </View>
        </>
      )}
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
