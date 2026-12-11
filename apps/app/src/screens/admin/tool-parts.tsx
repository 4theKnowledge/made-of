import type { ReactNode } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Switch, TextInput, View, type TextInputProps } from 'react-native';

import { Card } from '@/components/card';
import { Text } from '@/components/text';
import { Border, Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { AdminError } from '@/lib/admin';

import { FieldLabel } from './queue-parts';

/**
 * Pieces shared by the phone admin tools (T-0605: Combine daily, quick item
 * edits, previews). The review-queue screens' pieces are in queue-parts.tsx
 * (T-0604); both build on the app's own components.
 */

/** The server's explanation for a failed admin call, else its error code. */
export function adminMessage(e: unknown): string {
  if (e instanceof AdminError) return e.message;
  return e instanceof Error ? e.message : String(e);
}

/**
 * Ask before something destructive or final: the system alert on phones,
 * the browser's confirm on the web harness (as Account's reset does).
 */
export function confirmAction(title: string, body: string, confirmLabel: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(globalThis.confirm?.(`${title}\n\n${body}`) ?? false);
  return new Promise((resolve) =>
    Alert.alert(
      title,
      body,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: confirmLabel, style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );
}

/** A titled card: the web admin's `.feat` section. */
export function Section({ title, hint, tone, children }: { title: string; hint?: string; tone?: string; children: ReactNode }) {
  const c = useTheme();
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ gap: 4 }}>
        <Text variant="heading" accessibilityRole="header" style={tone ? { color: tone } : undefined}>
          {title}
        </Text>
        {hint ? (
          <Text variant="muted" style={{ fontSize: 13, lineHeight: 18, color: c.muted }}>
            {hint}
          </Text>
        ) : null}
      </View>
      {children}
    </Card>
  );
}

/** Item names as the web admin's pills; `dashed` marks the bonus row. */
export function Pills({ names, dashed, label }: { names: string[]; dashed?: boolean; label?: string }) {
  const c = useTheme();
  return (
    <View style={styles.pills} accessibilityLabel={label ? `${label}: ${names.join(', ')}` : names.join(', ')} accessible>
      {label ? <Text style={[styles.pillLabel, { color: c.muted }]}>{label}</Text> : null}
      {names.map((n, i) => (
        <View key={`${n}-${i}`} style={[styles.pill, { borderColor: c.line, borderStyle: dashed ? 'dashed' : 'solid' }]}>
          <Text style={{ fontSize: 12, lineHeight: 16 }}>{n}</Text>
        </View>
      ))}
    </View>
  );
}

/** A label and value on one line (read-only settings). */
export function KeyValue({ label, value }: { label: string; value: string }) {
  const c = useTheme();
  return (
    <View style={styles.kv} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={[styles.kvLabel, { color: c.muted }]}>{label}</Text>
      <Text style={styles.kvValue}>{value}</Text>
    </View>
  );
}

/** A switch with its label and an optional muted note, 44pt tall. */
export function SwitchRow({
  label,
  note,
  value,
  onChange,
  disabled,
}: {
  label: string;
  note?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const c = useTheme();
  return (
    <Pressable
      onPress={() => !disabled && onChange(!value)}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled: !!disabled }}
      accessibilityLabel={label}
      accessibilityHint={note}
      style={styles.switchRow}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 14 }}>{label}</Text>
        {note ? (
          <Text variant="muted" style={{ fontSize: 12, lineHeight: 16 }}>
            {note}
          </Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: c.accent, false: c.line }}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
    </Pressable>
  );
}

/** A labelled text field, as FeedbackSheet's. */
export function TextField({ label, hint, lines, ...input }: TextInputProps & { label: string; hint?: string; lines?: number }) {
  const c = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <FieldLabel>{label}</FieldLabel>
      <TextInput
        placeholderTextColor={c.muted}
        accessibilityLabel={label}
        multiline={!!lines}
        numberOfLines={lines}
        textAlignVertical={lines ? 'top' : 'center'}
        {...input}
        style={[
          styles.input,
          { borderColor: c.ink, backgroundColor: c.surface, color: c.ink },
          lines ? { minHeight: 22 * lines + 20 } : null,
          input.style,
        ]}
      />
      {hint ? (
        <Text variant="muted" style={{ fontSize: 11, lineHeight: 15 }}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

/** One choice of a short set, as chips (the run history's filter chips). */
export function ChoiceChips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const c = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <FieldLabel>{label}</FieldLabel>
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(o.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on, checked: on }}
              hitSlop={4}
              style={({ pressed }) => [
                styles.chip,
                { borderColor: on ? c.selected : c.line, backgroundColor: on ? c.selected : pressed ? c.soft : 'transparent' },
              ]}>
              <Text style={{ fontSize: 13, lineHeight: 17, color: on ? c.onSelected : c.ink }}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A muted one-liner, e.g. "Links and recipes are edited on the website." */
export function Note({ children, tone }: { children: ReactNode; tone?: string }) {
  const c = useTheme();
  return <Text style={{ fontSize: 13, lineHeight: 18, color: tone ?? c.muted }}>{children}</Text>;
}

const styles = StyleSheet.create({
  pills: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  pillLabel: { fontFamily: Fonts.mono, fontSize: 10, lineHeight: 14, letterSpacing: 0.6, marginRight: 2 },
  pill: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 1 },
  kv: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  kvLabel: { fontFamily: Fonts.mono, fontSize: 11, lineHeight: 15, letterSpacing: 0.6, textTransform: 'uppercase', width: 112 },
  kvValue: { flex: 1, fontSize: 14, lineHeight: 19 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  input: { borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, fontFamily: Fonts.body },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 10, paddingVertical: 6, minHeight: 36, justifyContent: 'center' },
});
