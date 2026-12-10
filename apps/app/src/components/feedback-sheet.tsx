import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, ApiError, type FeedbackType } from '@/lib/api';
import { useSession } from '@/lib/session';
import { openSignIn } from '@/lib/sign-in';

export interface FeedbackPrefill {
  type: FeedbackType;
  payload?: Record<string, unknown>;
}

const TYPES: [FeedbackType, string][] = [
  ['suggest_item', 'Suggest an item'],
  ['suggest_recipe', 'Suggest a recipe'],
  ['report', 'Something looks wrong'],
  ['other', 'Other / feedback'],
];

interface FormState {
  itemName: string;
  itemContext: string;
  recipeOutput: string;
  recipeInputs: string;
  recipeNote: string;
  reportNote: string;
  reportCategory: string | null;
  reportItemId: string | null;
  reportRecipeId: string | null;
  reportRecipeInputs: string[] | null;
  otherNote: string;
}

function emptyState(prefill?: FeedbackPrefill): FormState {
  const p = (prefill?.payload ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    itemName: str(p.name),
    itemContext: str(p.context),
    recipeOutput: str(p.output),
    recipeInputs: Array.isArray(p.inputs) ? (p.inputs as string[]).join(', ') : '',
    recipeNote: prefill?.type === 'suggest_recipe' ? str(p.note) : '',
    reportNote: prefill?.type === 'report' ? str(p.note) : '',
    reportCategory: typeof p.category === 'string' ? p.category : null,
    reportItemId: typeof p.itemId === 'string' ? p.itemId : null,
    reportRecipeId: typeof p.recipeId === 'string' ? p.recipeId : null,
    reportRecipeInputs: Array.isArray(p.recipeInputs) ? (p.recipeInputs as string[]) : null,
    otherNote: prefill?.type === 'other' ? str(p.note) : '',
  };
}

/** The web's buildPayload: the minimum each type needs, or null. */
function buildPayload(type: FeedbackType, s: FormState): Record<string, unknown> | null {
  if (type === 'suggest_item') {
    const name = s.itemName.trim();
    if (!name) return null;
    const context = s.itemContext.trim();
    return context ? { name, context } : { name };
  }
  if (type === 'suggest_recipe') {
    const inputs = s.recipeInputs
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    if (inputs.length < 2) return null;
    const output = s.recipeOutput.trim();
    const note = s.recipeNote.trim();
    return { inputs, ...(output ? { output } : {}), ...(note ? { note } : {}) };
  }
  if (type === 'report') {
    const note = s.reportNote.trim();
    if (!note && !s.reportRecipeId && !s.reportItemId) return null;
    return {
      ...(s.reportCategory ? { category: s.reportCategory } : {}),
      ...(note ? { note } : {}),
      ...(s.reportRecipeId ? { recipeId: s.reportRecipeId } : {}),
      ...(s.reportItemId ? { itemId: s.reportItemId } : {}),
      ...(s.reportRecipeInputs ? { recipeInputs: s.reportRecipeInputs } : {}),
    };
  }
  const note = s.otherNote.trim();
  return note ? { note } : null;
}

function reportSubject(s: FormState): { kind: 'item' | 'recipe'; label: string } | null {
  const inputs = s.reportRecipeInputs ?? [];
  if (inputs.length === 0) return null;
  if (s.reportCategory === 'recipe_wrong' || inputs.includes('=')) {
    const eq = inputs.indexOf('=');
    const label = eq >= 0 ? `${inputs.slice(0, eq).join(' + ')} = ${inputs.slice(eq + 1).join(', ')}` : inputs.join(' + ');
    return { kind: 'recipe', label };
  }
  if (s.reportCategory === 'item_wrong') return { kind: 'item', label: inputs[0] };
  return { kind: 'item', label: inputs.join(' ') };
}

/**
 * The web's feedback sheet (FeedbackSheet.tsx): four categories posted to
 * /api/feedback, same copy. Opened from Account ("Send feedback", the
 * footer's entry on the web) and from "Report a mistake" on item pages,
 * which seeds a report. A page sheet rather than @expo/ui's BottomSheet so
 * the system keyboard behaves in its text fields.
 */
export function FeedbackSheet({
  open,
  onDismiss,
  initial,
  /** Where the player was, sent as the web sends its page URL. */
  url,
}: {
  open: boolean;
  onDismiss: () => void;
  initial?: FeedbackPrefill;
  url?: string;
}) {
  const c = useTheme();
  const signedIn = !!useSession().user;
  const [type, setType] = useState<FeedbackType>(initial?.type ?? 'suggest_item');
  const [form, setForm] = useState<FormState>(() => emptyState(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // Reset each time the sheet opens, from the prefill.
  function reset() {
    setType(initial?.type ?? 'suggest_item');
    setForm(emptyState(initial));
    setError(null);
    setDone(false);
    setBusy(false);
  }

  async function submit() {
    setError(null);
    const payload = buildPayload(type, form);
    if (!payload) {
      setError('Please fill in the fields.');
      return;
    }
    setBusy(true);
    try {
      await api.feedback(type, payload, url);
      setDone(true);
    } catch (err) {
      const msg = err instanceof ApiError ? err.serverMessage : null;
      if (err instanceof ApiError && err.status === 429) setError('You’ve sent a lot of feedback — please try again in an hour.');
      else if (msg === 'auth_required') setError('Please sign in to suggest a recipe.');
      else if (msg === 'invalid_payload') setError('Please fill in the fields.');
      else setError(msg ?? 'Couldn’t send that. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  const set = (patch: Partial<FormState>) => setForm((s) => ({ ...s, ...patch }));
  const blocked = type === 'suggest_recipe' && !signedIn;
  const subject = type === 'report' ? reportSubject(form) : null;

  return (
    <Modal
      visible={open}
      onShow={reset}
      onRequestClose={onDismiss}
      animationType="slide"
      presentationStyle="pageSheet"
      accessibilityViewIsModal>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.surface }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[styles.head, { borderBottomColor: c.line }]}>
          <Text variant="heading" accessibilityRole="header" style={{ flex: 1 }}>
            Feedback
          </Text>
          <Pressable onPress={onDismiss} accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} style={styles.close}>
            <Text style={{ fontFamily: Fonts.bold, color: c.muted, fontSize: 18 }}>✕</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {done ? (
            <View style={{ gap: Spacing.three }}>
              <Text>Thanks — we’ll take a look.</Text>
              <View style={styles.actions}>
                <Btn
                  label="Send another"
                  onPress={() => {
                    setDone(false);
                    setForm(emptyState());
                  }}
                />
                <Btn label="Close" onPress={onDismiss} />
              </View>
            </View>
          ) : (
            <>
              <View style={{ gap: 6 }} accessibilityRole="radiogroup" accessibilityLabel="What’s this about?">
                <Text variant="muted" style={{ fontSize: 12 }}>
                  What’s this about?
                </Text>
                {TYPES.map(([value, label]) => {
                  const on = type === value;
                  return (
                    <Pressable
                      key={value}
                      onPress={() => setType(value)}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: on }}
                      style={[styles.option, { borderColor: c.ink, backgroundColor: on ? c.soft : c.surface }]}>
                      <View style={[styles.radio, { borderColor: c.ink }]}>{on && <View style={[styles.radioDot, { backgroundColor: c.ink }]} />}</View>
                      <Text style={{ fontSize: 14 }}>{label}</Text>
                    </Pressable>
                  );
                })}
              </View>

              {blocked ? (
                <View style={{ gap: Spacing.two }}>
                  <Text variant="muted" style={{ fontSize: 13 }}>
                    Recipe suggestions need an account so we can credit you and reply.
                  </Text>
                  <View style={{ alignSelf: 'flex-start' }}>
                    <Btn
                      label="Sign in"
                      onPress={() => {
                        // One sheet at a time: this page sheet goes, then sign-in opens.
                        onDismiss();
                        setTimeout(() => openSignIn(), 450);
                      }}
                    />
                  </View>
                </View>
              ) : type === 'suggest_item' ? (
                <>
                  <Field label="Item name" required value={form.itemName} onChange={(v) => set({ itemName: v })} placeholder="e.g. opal" />
                  <Field
                    label="Where did you expect to find it?"
                    hint="Optional — helps us slot it in."
                    value={form.itemContext}
                    onChange={(v) => set({ itemContext: v })}
                    placeholder="I was looking for it under…"
                    lines={3}
                  />
                </>
              ) : type === 'suggest_recipe' ? (
                <>
                  <Field
                    label="Inputs (comma-separated)"
                    required
                    value={form.recipeInputs}
                    onChange={(v) => set({ recipeInputs: v })}
                    placeholder="e.g. clay, fire"
                  />
                  <Field
                    label="Output"
                    hint="What should the recipe make?"
                    value={form.recipeOutput}
                    onChange={(v) => set({ recipeOutput: v })}
                    placeholder="e.g. brick"
                  />
                  <Field
                    label="Note"
                    hint="Optional — why this recipe makes sense."
                    value={form.recipeNote}
                    onChange={(v) => set({ recipeNote: v })}
                    lines={3}
                  />
                </>
              ) : type === 'report' ? (
                <>
                  {subject && (
                    <View style={[styles.subject, { backgroundColor: c.soft }]}>
                      <Text variant="muted" style={{ fontSize: 13 }}>
                        Reporting {subject.kind}: <Text style={{ fontFamily: Fonts.bold, fontSize: 13 }}>{subject.label}</Text>
                      </Text>
                    </View>
                  )}
                  <Field
                    label="What’s wrong?"
                    required
                    value={form.reportNote}
                    onChange={(v) => set({ reportNote: v })}
                    placeholder="This doesn’t feel right because…"
                    lines={4}
                  />
                </>
              ) : (
                <Field label="Your feedback" required value={form.otherNote} onChange={(v) => set({ otherNote: v })} lines={5} />
              )}

              {error && <Text style={{ color: c.bad, fontSize: 13 }}>{error}</Text>}

              <View style={[styles.actions, { justifyContent: 'flex-end' }]}>
                <Btn label="Cancel" onPress={onDismiss} />
                <Btn label={busy ? 'Sending…' : 'Send'} primary onPress={submit} disabled={busy || blocked} />
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Field({
  label,
  hint,
  required,
  value,
  onChange,
  placeholder,
  lines,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  lines?: number;
}) {
  const c = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ fontSize: 12, fontFamily: Fonts.bold }}>
        {label}
        {required && <Text style={{ color: c.bad, fontSize: 12 }}> *</Text>}
      </Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={c.muted}
        accessibilityLabel={label}
        multiline={!!lines}
        numberOfLines={lines}
        textAlignVertical={lines ? 'top' : 'center'}
        style={[
          styles.input,
          { borderColor: c.ink, backgroundColor: c.surface, color: c.ink },
          lines ? { minHeight: 22 * lines + 20 } : null,
        ]}
      />
      {hint && (
        <Text variant="muted" style={{ fontSize: 11, lineHeight: 15 }}>
          {hint}
        </Text>
      )}
    </View>
  );
}

/** The web's `.btn` (and `.btn.primary`). */
export function Btn({
  label,
  onPress,
  primary,
  disabled,
  tone,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  /** `bad` draws the destructive outline (Delete account). */
  tone?: 'bad';
}) {
  const c = useTheme();
  const fg = primary ? c.bg : tone === 'bad' ? c.bad : c.ink;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.btn,
        {
          borderColor: tone === 'bad' ? c.line : c.ink,
          backgroundColor: primary ? c.ink : pressed ? c.soft : c.surface,
          opacity: disabled ? 0.5 : 1,
        },
      ]}>
      <Text style={{ fontFamily: Fonts.bold, fontSize: 14, color: fg }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.four, paddingVertical: Spacing.three, borderBottomWidth: StyleSheet.hairlineWidth },
  close: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  body: { padding: Spacing.four, gap: Spacing.three, paddingBottom: Spacing.six },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 12, borderWidth: Border.width, borderRadius: 3, minHeight: 44 },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 9, height: 9, borderRadius: 5 },
  subject: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 3 },
  input: { borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, fontFamily: Fonts.body },
  actions: { flexDirection: 'row', gap: Spacing.two, flexWrap: 'wrap' },
  btn: { borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 16, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
});
