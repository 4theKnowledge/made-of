import { BottomSheet, RNHostView } from '@expo/ui';
import { SIGN_IN_CODE_LENGTH, SIGN_IN_CODE_TTL_SEC } from '@made-of/contract/sign-in';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Btn } from '@/components/feedback-sheet';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { apiBase } from '@/lib/api';
import { authClient } from '@/lib/auth-client';
import { apiFetch } from '@/lib/cookies';
import { refreshSession, useSession } from '@/lib/session';
import { closeSignIn, useSignInSheet } from '@/lib/sign-in';
import { openWeb } from '@/lib/site';
import { failDetail, failText } from '../../../../packages/core/src/fail-reason';

const MINUTES = SIGN_IN_CODE_TTL_SEC / 60;
const INVITE_ERROR = /invite code is required/i;

/** How long asking for a code may take before it counts as too slow. */
const SEND_TIMEOUT_MS = 15_000;

type Failure = { error: string; detail?: string | null };

/** What a thrown request error says (T-0783): why, and the error itself in
 *  small print, so "check your connection" is only said when it's true. */
function failure(e: unknown): Failure {
  return { error: failText(e), detail: failDetail(e) };
}

/** POST /api/sign-in/request for a code (the invite gate, then the email). */
async function requestCode(email: string, invite: string): Promise<Failure | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await apiFetch(`${apiBase()}/api/sign-in/request`, {
      signal: abort.signal,
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        email,
        method: 'code',
        ...(invite ? { invite } : {}),
      }),
    });
    if (res.ok) return null;
    const body = (await res.json().catch(() => null)) as {
      error?: string;
    } | null;
    return { error: body?.error ?? failText({ status: res.status }) };
  } catch (e) {
    return failure(abort.signal.aborted ? Object.assign(new Error('Timed out'), { name: 'TimeoutError' }) : e);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sign in by email code (T-0577; runbook 5a): one bottom sheet, opened from
 * Account and from the prompts that ask a guest to sign in (lib/sign-in.ts).
 * Email first (with the web's 13+ confirmation, and its invite field when
 * the server asks for one), then the 6-digit code, which iOS offers from
 * Mail above the keyboard. A guest's anonymous account merges into the
 * account they sign in to, on the server.
 *
 * Per the design spec: grabber, no Close button; swiping down cancels.
 * Apple, Google and passkey buttons go above the email field when they land.
 */
export function SignInSheet() {
  const c = useTheme();
  const { open, reason, seq } = useSignInSheet();
  return (
    <BottomSheet isPresented={open} onDismiss={closeSignIn} containerColor={c.surface}>
      <RNHostView matchContents={{ vertical: true }}>
        {/* Keyed per opening: each one starts at the email step. */}
        <SignInForm key={seq} reason={reason} />
      </RNHostView>
    </BottomSheet>
  );
}

function SignInForm({ reason }: { reason: string | null }) {
  const c = useTheme();
  const { guest } = useSession();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [invite, setInvite] = useState('');
  const [needInvite, setNeedInvite] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);

  async function send() {
    const addr = email.trim().toLowerCase();
    if (!addr) return;
    if (!confirmed) {
      setError('Please confirm you are 13 or older.');
      return;
    }
    setBusy(true);
    setError(null);
    setDetail(null);
    const err = await requestCode(addr, invite.trim());
    setBusy(false);
    if (err) {
      if (INVITE_ERROR.test(err.error)) setNeedInvite(true);
      setError(err.error);
      setDetail(err.detail ?? null);
      return;
    }
    setCode('');
    setStep('code');
  }

  async function verify(otp: string) {
    setBusy(true);
    setError(null);
    setDetail(null);
    try {
      const res = await authClient.signIn.emailOtp({
        email: email.trim().toLowerCase(),
        otp,
      });
      if (res.error) {
        setError(
          res.error.status === 429
            ? 'Too many tries. Wait a minute, then send a new code.'
            : 'That code didn’t work. Check it, or send a new one.',
        );
        setCode('');
        return;
      }
      await refreshSession();
      closeSignIn();
    } catch (e) {
      const f = failure(e);
      setError(f.error);
      setDetail(f.detail ?? null);
    } finally {
      setBusy(false);
    }
  }

  function onCode(v: string) {
    const digits = v.replace(/\D/g, '').slice(0, SIGN_IN_CODE_LENGTH);
    setCode(digits);
    if (digits.length === SIGN_IN_CODE_LENGTH && !busy) void verify(digits);
  }

  const input = [styles.input, { borderColor: c.ink, color: c.ink, backgroundColor: c.surface }];

  return (
    <View style={styles.body} accessibilityLabel="Sign in" accessibilityViewIsModal onAccessibilityEscape={closeSignIn}>
      {step === 'email' ? (
        <>
          <Text variant="kicker">Sign in</Text>
          <Text variant="heading">No password. Just an email.</Text>
          <Text variant="muted">
            {reason ??
              'Enter your email and we’ll send you a code to sign in. Signing in lets you save your Combine collection, personal bests and pinned items across devices.'}
          </Text>
          {guest && <Text variant="muted">What you’ve played on this phone comes with you.</Text>}
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            placeholderTextColor={c.muted}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            keyboardType="email-address"
            returnKeyType="send"
            onSubmitEditing={send}
            accessibilityLabel="Email"
            style={input}
          />
          {needInvite && (
            <View style={{ gap: 4 }}>
              <Text variant="muted" style={{ fontSize: 13 }}>
                Invite code (new accounts only — leave blank if you already have one)
              </Text>
              <TextInput
                value={invite}
                onChangeText={setInvite}
                placeholder="your-code"
                placeholderTextColor={c.muted}
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                accessibilityLabel="Invite code"
                style={[input, { fontFamily: Fonts.mono }]}
              />
            </View>
          )}
          <Pressable
            onPress={() => setConfirmed(!confirmed)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: confirmed }}
            style={styles.check}>
            <View
              style={[
                styles.box,
                {
                  borderColor: c.ink,
                  backgroundColor: confirmed ? c.ink : c.surface,
                },
              ]}>
              {confirmed && (
                <Text
                  style={{
                    color: c.bg,
                    fontFamily: Fonts.bold,
                    fontSize: 13,
                    lineHeight: 16,
                  }}>
                  ✓
                </Text>
              )}
            </View>
            <Text style={{ flex: 1, fontSize: 14 }}>I confirm I am 13 or older (16+ if in the EU).</Text>
          </Pressable>
          {error && <Text style={{ color: c.bad, fontSize: 13 }}>{error}</Text>}
          {error && detail ? (
            <Text selectable style={{ color: c.muted, fontSize: 11.5, fontFamily: Fonts.mono }}>
              {detail}
            </Text>
          ) : null}
          <View style={{ alignSelf: 'flex-start' }}>
            <Btn label={busy ? 'Sending…' : 'Send sign-in code'} primary onPress={send} disabled={busy || !email.trim()} />
          </View>
          <Text variant="muted" style={{ fontSize: 13 }}>
            By continuing you confirm you are 13 or older and agree to our{' '}
            <Text style={[styles.link, { color: c.accent }]} onPress={() => openWeb('/terms')}>
              Terms
            </Text>{' '}
            and{' '}
            <Text style={[styles.link, { color: c.accent }]} onPress={() => openWeb('/privacy')}>
              Privacy
            </Text>
            .
          </Text>
        </>
      ) : (
        <>
          <Text variant="kicker">Sign in</Text>
          <Text variant="heading">Check your email</Text>
          <Text variant="muted">
            We sent a {SIGN_IN_CODE_LENGTH}-digit code to <Text style={{ fontFamily: Fonts.bold }}>{email.trim()}</Text>. It works for{' '}
            {MINUTES} minutes.
          </Text>
          <TextInput
            autoFocus
            value={code}
            onChangeText={onCode}
            placeholder={'0'.repeat(SIGN_IN_CODE_LENGTH)}
            placeholderTextColor={c.line}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete={Platform.OS === 'android' ? 'sms-otp' : 'one-time-code'}
            maxLength={SIGN_IN_CODE_LENGTH}
            editable={!busy}
            accessibilityLabel={`${SIGN_IN_CODE_LENGTH}-digit code`}
            style={[input, styles.code]}
          />
          {error && <Text style={{ color: c.bad, fontSize: 13 }}>{error}</Text>}
          {error && detail ? (
            <Text selectable style={{ color: c.muted, fontSize: 11.5, fontFamily: Fonts.mono }}>
              {detail}
            </Text>
          ) : null}
          <View style={styles.row}>
            <Btn
              label={busy ? 'Checking…' : 'Sign in'}
              primary
              onPress={() => verify(code)}
              disabled={busy || code.length !== SIGN_IN_CODE_LENGTH}
            />
            <Btn label="Send a new code" onPress={send} disabled={busy} />
          </View>
          <Text variant="muted" style={{ fontSize: 13 }}>
            Didn’t arrive? Check spam, or{' '}
            <Text
              style={[styles.link, { color: c.accent }]}
              onPress={() => {
                setError(null);
                setStep('email');
              }}>
              use a different email
            </Text>
            .
          </Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: Spacing.three, padding: 20, paddingBottom: 32 },
  input: {
    borderWidth: Border.width,
    borderRadius: 3,
    paddingHorizontal: 12,
    minHeight: 44,
    fontSize: 15,
    fontFamily: Fonts.body,
  },
  code: {
    fontFamily: Fonts.mono,
    fontSize: 28,
    letterSpacing: 10,
    minHeight: 56,
    textAlign: 'center',
  },
  check: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  box: {
    width: 22,
    height: 22,
    borderWidth: 1.5,
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: { flexDirection: 'row', gap: Spacing.two, flexWrap: 'wrap' },
  link: { textDecorationLine: 'underline', fontSize: 13 },
});
