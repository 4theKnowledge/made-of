import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { ToastHost } from '@/components/toast';
import { Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { AdminError } from '@/lib/admin';

/**
 * Pieces shared by the phone admin screens (T-0604: review queue, feedback,
 * banners). Everything else comes from the app's existing components.
 */

export const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** The web admin's timestamp: "11 Dec 2026, 14:30" in the device's zone. */
export function fmtWhen(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Just the day, for list rows: "11 Dec 2026". */
export function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * The web admin's toast text: "Update failed: invalid_status". A step-up
 * that didn't happen (cancelled Face ID, no passcode) says so in its own
 * words instead.
 */
export function failText(prefix: string, e: unknown): string {
  // Status 0: the step-up failed on the phone, before any request.
  if (e instanceof AdminError && e.status === 0) return e.message;
  const code = e instanceof AdminError ? e.code : e instanceof Error ? e.message : String(e);
  return `${prefix}: ${code}`;
}

/** A small uppercase tag (the web admin's type, status and audience tags). */
export function Tag({ label, tone, filled }: { label: string; tone?: string; filled?: boolean }) {
  const c = useTheme();
  const color = tone ?? c.muted;
  return (
    <View style={[styles.tag, { borderColor: filled ? color : tone ?? c.line, backgroundColor: filled ? color : 'transparent' }]}>
      <Text style={[styles.tagText, { color: filled ? c.surface : color }]}>{label}</Text>
    </View>
  );
}

export function Tags({ children }: { children: ReactNode }) {
  return <View style={styles.tags}>{children}</View>;
}

/**
 * A page sheet for an admin form with text fields (as FeedbackSheet: the
 * system keyboard behaves in a page sheet). Swipe down, or Android's back,
 * cancels; no Close button (design spec section 2). It mounts its own
 * toast host, since a native sheet covers the app's.
 */
export function FormSheet({
  open,
  title,
  onDismiss,
  children,
}: {
  open: boolean;
  title: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const c = useTheme();
  return (
    <Modal visible={open} onRequestClose={onDismiss} animationType="slide" presentationStyle="pageSheet">
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: c.surface }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        accessibilityViewIsModal
        onAccessibilityEscape={onDismiss}>
        <View style={styles.grabberRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={[styles.grabber, { backgroundColor: c.line }]} />
        </View>
        <Text variant="heading" accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
        <ToastHost inSheet />
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** A field's label, as FeedbackSheet's. */
export function FieldLabel({ children }: { children: ReactNode }) {
  return <Text style={{ fontSize: 12, fontFamily: Fonts.bold }}>{children}</Text>;
}

const styles = StyleSheet.create({
  tags: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  tag: { borderWidth: 1, borderRadius: 3, paddingHorizontal: 6, paddingVertical: 1 },
  tagText: { fontFamily: Fonts.mono, fontSize: 10, lineHeight: 14, letterSpacing: 0.6, textTransform: 'uppercase' },
  grabberRow: { alignItems: 'center', paddingTop: 8, paddingBottom: 4 },
  grabber: { width: 36, height: 5, borderRadius: 3 },
  title: { paddingHorizontal: Spacing.four, paddingTop: Spacing.two },
  body: { padding: Spacing.four, gap: Spacing.three, paddingBottom: Spacing.six },
});
