import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { Btn } from '@/components/feedback-sheet';
import { Text } from '@/components/text';
import { Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, ApiError, type AccountStats, type NotificationPref, type SessionUser } from '@/lib/api';
import { forgetSession, refreshSession, signOut } from '@/lib/session';
import { openSignIn } from '@/lib/sign-in';
import { StatsPanel } from '@/screens/account/stats-panel';

/**
 * The web's /account for a signed-in player, in the same order: details,
 * display name, notifications, stats, manage. The data is the caller's own
 * (the routes check the session on the server).
 */
export function SignedInAccount({
  user,
  stats,
  prefs,
  onPrefs,
}: {
  user: SessionUser;
  stats: { data: AccountStats | null; error: Error | null; retry: () => void };
  prefs: NotificationPref[] | null;
  onPrefs: (p: NotificationPref[]) => void;
}) {
  return (
    <>
      <Card style={{ gap: 10 }}>
        <Detail label="Email">
          <Text>{user.email}</Text>
        </Detail>
        <Detail label="Verification">
          <Verification verified={user.emailVerified} />
        </Detail>
        <Detail label="Plan">
          <Text>{user.tier === 'paid' ? 'Family' : 'Free'}</Text>
        </Detail>
        {user.role === 'admin' && (
          <Detail label="Role">
            <Text>Admin · admin screens come to the app soon; use the website for now.</Text>
          </Detail>
        )}
        <Detail label="Member since">
          <Text>{new Date(user.createdAt).toLocaleDateString()}</Text>
        </Detail>
      </Card>

      <Section title="Display name">
        <HandlePicker initial={user.handle ?? null} locked={!!user.handleLockedAt} />
      </Section>

      {prefs && (
        <Section title="Notifications">
          <Notifications prefs={prefs} onPrefs={onPrefs} emailVerified={user.emailVerified} />
        </Section>
      )}

      <Section title="Your stats">
        {stats.data ? (
          <StatsPanel stats={stats.data} />
        ) : stats.error ? (
          <Pressable onPress={stats.retry} accessibilityRole="button">
            <Text variant="muted">
              Couldn’t load your stats. <Text variant="link">Try again</Text>
            </Text>
          </Pressable>
        ) : (
          <ActivityIndicator style={{ alignSelf: 'flex-start' }} />
        )}
      </Section>

      <Section title="Manage">
        <Manage />
      </Section>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card style={{ gap: Spacing.three }}>
      <Text variant="heading" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </Card>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.detail}>
      <Text variant="muted" style={styles.dt}>
        {label}
      </Text>
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}

function Verification({ verified }: { verified: boolean }) {
  return verified ? (
    <View style={{ gap: 4 }}>
      <Badge tone="good" label="Verified" />
      <Text variant="muted" style={{ fontSize: 13 }}>
        Signing in with your email counts as verification.
      </Text>
    </View>
  ) : (
    <View style={{ gap: 4 }}>
      <Badge tone="warn" label="Not verified" />
      <Text variant="muted" style={{ fontSize: 13 }}>
        Enter a sign-in code from your email to verify.
      </Text>
      {/* Signing in by code marks the address verified (T-0577). */}
      <View style={{ alignSelf: 'flex-start' }}>
        <Btn label="Send a code" onPress={() => openSignIn('Signing in with a code from your email verifies it.')} />
      </View>
    </View>
  );
}

function Badge({ tone, label }: { tone: 'good' | 'warn'; label: string }) {
  // The web's fixed badge colours, readable on both themes.
  const k = tone === 'good' ? { bg: '#DFF3D4', fg: '#1F5B10', border: '#8EC37A' } : { bg: '#FBE8C6', fg: '#6B4A0F', border: '#D9B266' };
  return (
    <View style={[styles.badge, { backgroundColor: k.bg, borderColor: k.border }]}>
      <View style={[styles.badgeDot, { backgroundColor: k.fg }]} />
      <Text style={{ color: k.fg, fontFamily: Fonts.bold, fontSize: 12 }}>{label}</Text>
    </View>
  );
}

/** The web's HandlePicker: reroll until you like it, then keep it for good. */
function HandlePicker({ initial, locked: initialLocked }: { initial: string | null; locked: boolean }) {
  const c = useTheme();
  const [handle, setHandle] = useState(initial);
  const [locked, setLocked] = useState(initialLocked);
  const [busy, setBusy] = useState<'reroll' | 'keep' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: 'reroll' | 'keep') {
    setBusy(kind);
    setError(null);
    try {
      if (kind === 'reroll') setHandle(await api.rerollHandle());
      else if (handle) {
        await api.keepHandle(handle);
        setLocked(true);
        void refreshSession();
      }
    } catch (e) {
      setError((e instanceof ApiError && e.serverMessage) || (kind === 'reroll' ? 'Could not reroll' : 'Could not save'));
    } finally {
      setBusy(null);
    }
  }

  if (locked) {
    return (
      <View style={{ gap: 6 }}>
        <Text style={styles.handle}>{handle}</Text>
        <Text variant="muted" style={{ fontSize: 12 }}>
          Names are permanent — this one is yours.
        </Text>
      </View>
    );
  }
  return (
    <View style={{ gap: 10 }}>
      <Text style={[styles.handle, { fontSize: 18 }]}>{handle ?? '—'}</Text>
      <View style={styles.row}>
        <Btn label={busy === 'keep' ? 'Saving…' : 'Keep this name'} onPress={() => run('keep')} disabled={busy !== null || !handle} />
        <Btn label={busy === 'reroll' ? 'Rolling…' : 'Try another'} onPress={() => run('reroll')} disabled={busy !== null} />
      </View>
      <Text variant="muted" style={{ fontSize: 12 }}>
        Pick carefully — names can’t be changed once saved.
      </Text>
      {error && <Text style={{ color: c.bad, fontSize: 13 }}>{error}</Text>}
    </View>
  );
}

/** The web's NotificationsPanel: today only the daily reminder email. */
function Notifications({
  prefs,
  onPrefs,
  emailVerified,
}: {
  prefs: NotificationPref[];
  onPrefs: (p: NotificationPref[]) => void;
  emailVerified: boolean;
}) {
  const c = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const daily = prefs.find((p) => p.kind === 'daily_reminder' && p.channel === 'email');
  if (!daily) return null;
  let tz: string | null = null;
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    tz = null;
  }

  async function toggle() {
    if (!daily) return;
    setBusy(true);
    setError(null);
    try {
      onPrefs(await api.setNotification(daily, !daily.enabled));
    } catch {
      setError('Couldn’t save that. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 10 }}>
      <View style={styles.notifRow}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ fontFamily: Fonts.bold }}>Daily reminder email</Text>
          <Text variant="muted" style={{ fontSize: 13 }}>
            One email around 10am your time, only on days you haven’t opened the daily yet.
          </Text>
        </View>
        <Pressable
          onPress={toggle}
          disabled={busy}
          accessibilityRole="switch"
          accessibilityState={{ checked: daily.enabled, disabled: busy }}
          accessibilityLabel="Daily reminder email"
          style={({ pressed }) => [styles.popsw, { borderColor: c.ink, backgroundColor: pressed ? c.soft : c.surface, opacity: busy ? 0.6 : 1 }]}>
          <View style={[styles.swDot, { backgroundColor: daily.enabled ? c.good : c.line }]} />
          <Text style={{ fontFamily: Fonts.bold, fontSize: 14 }}>{daily.enabled ? 'On' : 'Off'}</Text>
        </Pressable>
      </View>
      {daily.enabled && !emailVerified && (
        <Text style={{ color: c.warn, fontSize: 13 }}>Verify your email above to start getting reminders.</Text>
      )}
      <Text variant="muted" style={{ fontSize: 12 }}>
        Times use {tz ? <Text variant="mono" style={{ fontSize: 12 }}>{tz}</Text> : 'your device’s timezone'}.
      </Text>
      {error && <Text style={{ color: c.bad, fontSize: 13 }}>{error}</Text>}
    </View>
  );
}

const DELETE_BODY =
  'This deletes your account, sign-in data, collection and unfinished runs. Finished scores stay with nothing linking them to you. This can’t be undone.';

/** Ask before deleting: the system alert on phones, the browser's confirm on the web harness. */
function confirmDelete(): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(globalThis.confirm?.(`Delete your account?\n\n${DELETE_BODY}`) ?? false);
  return new Promise((resolve) =>
    Alert.alert('Delete your account?', DELETE_BODY, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Delete account', style: 'destructive', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );
}

/** The web's AccountActions: sign out, and delete the account (Apple requires it in the app). */
function Manage() {
  const c = useTheme();
  const [busy, setBusy] = useState<'out' | 'del' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function doSignOut() {
    setBusy('out');
    await signOut();
    setBusy(null);
  }

  async function doDelete() {
    if (!(await confirmDelete())) return;
    setBusy('del');
    setError(null);
    try {
      await api.deleteAccount();
      forgetSession();
    } catch {
      setError('Could not delete account. Try again later.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={{ gap: 12, alignItems: 'flex-start' }}>
      <Btn label={busy === 'out' ? 'Signing out…' : 'Sign out'} onPress={doSignOut} disabled={busy !== null} />
      <Btn label={busy === 'del' ? 'Deleting…' : 'Delete account'} onPress={doDelete} disabled={busy !== null} tone="bad" />
      {error && <Text style={{ color: c.bad, fontSize: 13 }}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  detail: { flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
  dt: { width: 104 },
  badge: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  badgeDot: { width: 6, height: 6, borderRadius: 3 },
  handle: { fontFamily: Fonts.mono, fontSize: 15 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  notifRow: { flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
  popsw: { flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: 1.5, borderRadius: 3, paddingHorizontal: 12, minHeight: 44 },
  swDot: { width: 8, height: 8, borderRadius: 4 },
});
