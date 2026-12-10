import { MenuView, type MenuAction } from '@expo/ui/community/menu';
import { useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import type { LinkMode } from './game';
import { TitleLabel } from './mode-title.shared';

/** The web's LinkModeDialog options, by their bold titles (a native menu item has no second line). */
const OPTIONS: { value: LinkMode; label: string }[] = [
  { value: 'daily', label: 'Today’s puzzle' },
  { value: 'free', label: 'Free play' },
];
/** Free play's "Pick a new pair" (the web's dialog action), shown while a pair is in play. */
const NEW_PAIR = 'Pick a new pair';

export interface ModeTitleProps {
  /** "Daily Link #45" or "Free play". */
  title: string;
  mode: LinkMode;
  onChange: (mode: LinkMode) => void;
  /** Free play with a pair picked: drop it and pick again. */
  onNewPair?: () => void;
}

/**
 * Link's header title (D20, T-0561): "Daily Link #45 ⌄", the platform's own
 * menu (SwiftUI Menu on iOS, Compose DropdownMenu on Android, via @expo/ui's
 * MenuView, as Combine's header does) to pick Daily or Free play. MenuView
 * doesn't fire in the web test harness, so there it opens a small list.
 */
export function ModeTitle(props: ModeTitleProps) {
  const { title, mode, onChange, onNewPair } = props;
  if (Platform.OS === 'web') return <WebModeTitle {...props} />;
  const actions: MenuAction[] = OPTIONS.map((o) => ({ id: o.value, title: o.label, state: o.value === mode ? 'on' : 'off' }));
  if (mode === 'free' && onNewPair)
    actions.push({ id: 'pair', title: '', displayInline: true, subactions: [{ id: 'new-pair', title: NEW_PAIR, image: 'arrow.triangle.2.circlepath' }] });
  return (
    <MenuView
      title="Link mode"
      actions={actions}
      onPressAction={({ nativeEvent }) => {
        const m = nativeEvent.event;
        if (m === 'new-pair') onNewPair?.();
        else if ((m === 'daily' || m === 'free') && m !== mode) onChange(m);
      }}
      testID="link-mode">
      <View accessible accessibilityRole="button" accessibilityLabel={`${title}. Change mode`}>
        <View pointerEvents="none">
          <TitleLabel title={title} />
        </View>
      </View>
    </MenuView>
  );
}

function WebModeTitle({ title, mode, onChange, onNewPair }: ModeTitleProps) {
  const c = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <>
      <TitleLabel title={title} onPress={() => setOpen(true)} />
      <Modal transparent visible={open} onRequestClose={() => setOpen(false)} animationType="none">
        <Pressable style={styles.scrim} onPress={() => setOpen(false)} accessibilityLabel="Close">
          <View style={[styles.menu, { backgroundColor: c.surface, borderColor: c.line }]} accessibilityRole="menu">
            {OPTIONS.map((o) => (
              <Pressable
                key={o.value}
                accessibilityRole="menuitem"
                accessibilityState={{ selected: o.value === mode }}
                onPress={() => {
                  setOpen(false);
                  onChange(o.value);
                }}
                style={({ pressed }) => [styles.item, { backgroundColor: pressed ? c.soft : 'transparent' }]}>
                <Text style={{ width: 18, color: c.ink }}>{o.value === mode ? '✓' : ''}</Text>
                <Text style={{ fontFamily: Fonts.medium, fontSize: 16, color: c.ink }}>{o.label}</Text>
              </Pressable>
            ))}
            {mode === 'free' && onNewPair ? (
              <Pressable
                accessibilityRole="menuitem"
                onPress={() => {
                  setOpen(false);
                  onNewPair();
                }}
                style={({ pressed }) => [styles.item, { borderTopWidth: 1, borderTopColor: c.line, backgroundColor: pressed ? c.soft : 'transparent' }]}>
                <Text style={{ width: 18 }} />
                <Text style={{ fontFamily: Fonts.medium, fontSize: 16, color: c.ink }}>{NEW_PAIR}</Text>
              </Pressable>
            ) : null}
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, alignItems: 'center', paddingTop: 150 },
  menu: { minWidth: 200, borderWidth: 1, borderRadius: Border.radius * 2, paddingVertical: Spacing.one, boxShadow: '0 6px 20px rgba(0,0,0,0.18)' },
  item: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 44, paddingHorizontal: Spacing.four },
});
