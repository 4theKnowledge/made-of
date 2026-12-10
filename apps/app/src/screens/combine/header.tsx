import { MenuView, type MenuAction } from '@expo/ui/community/menu';
import { Alert, Platform, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { NowPlayingHeaderChip } from '@/components/now-playing-bar';
import { Text } from '@/components/text';
import { Fonts, type Palette } from '@/constants/theme';
import { useSetting } from '@/lib/settings';

import type { CombineTheme, CombineView } from './api';
import { shortDay } from './format';
import { sfx } from './sound';
import { Spot } from './spot';

/**
 * Combine's top row in the native stack header (D20, a trial): the mode as
 * a drop-down title, then the game switch and More on the right. Menus are
 * the platform's own (SwiftUI Menu on iOS, Compose DropdownMenu on Android,
 * via @expo/ui's MenuView). The web build is a test harness and MenuView
 * doesn't fire there, so it opens the old sheets instead, as does the
 * tutorial, whose lessons walk through the More sheet.
 */
const NATIVE_MENUS = Platform.OS !== 'web';

function Chevron({ color }: { color: string }) {
  return (
    <Svg width={14} height={14} viewBox="0 0 24 24" aria-hidden>
      <Path d="M6 9l6 6 6-6" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function modeLabel(view: CombineView | null, mode: string) {
  if (view?.mode === 'tutorial') return 'Tutorial';
  if (mode === 'daily') return view?.daily ? `Daily · ${shortDay(view.daily)}` : 'Daily';
  return view?.mode === 'fast' ? 'Fast' : 'Endless';
}

/** "Endless ⌄" / "Daily · Dec 11 ⌄": the modes and themes, like the web's mode sheet. */
export function ModeTitle({
  view,
  mode,
  theme,
  themes,
  themeName,
  colors,
  inTutorial,
  onPick,
  onSheet,
  onExitTutorial,
}: {
  view: CombineView | null;
  mode: string;
  theme: string;
  themes: CombineTheme[];
  themeName: string;
  colors: Palette;
  inTutorial: boolean;
  onPick: (mode: 'daily' | 'endless', theme: string) => void;
  /** The web harness: the mode sheet. */
  onSheet: () => void;
  onExitTutorial: () => void;
}) {
  const label = modeLabel(view, mode);
  const trigger = (
    <View style={styles.title} pointerEvents={NATIVE_MENUS && !inTutorial ? 'none' : 'auto'}>
      <Text style={[styles.titleText, { color: mode === 'daily' ? colors.accent : colors.ink }]} numberOfLines={1}>
        {label}
      </Text>
      {inTutorial ? (
        <Text style={[styles.titleText, { color: colors.muted }]}>✕</Text>
      ) : (
        <Chevron color={colors.ink} />
      )}
    </View>
  );
  const a11y = inTutorial
    ? 'Exit the tutorial'
    : `Theme: ${mode === 'daily' ? `Daily, ${view?.daily ?? ''}` : `Endless, ${themeName}`}. Change theme`;
  // In the tutorial the title leaves it, as the web's mode button does.
  if (inTutorial || !NATIVE_MENUS) {
    return (
      <Pressable onPress={inTutorial ? onExitTutorial : onSheet} accessibilityRole="button" accessibilityLabel={a11y} hitSlop={8}>
        {trigger}
      </Pressable>
    );
  }
  const on = (yes: boolean) => (yes ? ('on' as const) : ('off' as const));
  const actions: MenuAction[] = [
    {
      id: 'daily',
      title: 'Daily',
      displayInline: true,
      subactions: [{ id: 'daily:everything', title: 'Today’s daily', image: 'calendar', state: on(mode === 'daily') }],
    },
    {
      id: 'endless',
      title: 'Endless',
      displayInline: true,
      subactions: themes.map((t) => ({ id: `endless:${t.code}`, title: t.label, state: on(mode === 'endless' && theme === t.code) })),
    },
  ];
  return (
    <MenuView
      title="Choose a mode"
      actions={actions}
      onPressAction={({ nativeEvent }) => {
        const [m, t] = nativeEvent.event.split(':');
        if (m !== 'daily' && m !== 'endless') return;
        if (m === mode && (m === 'daily' || t === theme)) return;
        onPick(m, t);
      }}
      testID="combine-mode">
      <View accessible accessibilityRole="button" accessibilityLabel={a11y}>
        {trigger}
      </View>
    </MenuView>
  );
}

/** The game switch (when Link is in progress) and More. */
export function HeaderRight({
  colors,
  inTutorial,
  spotMore,
  canEnd,
  onSheet,
  onBook,
  onHelp,
  onTutorial,
  onFeedback,
  onEnd,
}: {
  colors: Palette;
  inTutorial: boolean;
  spotMore: boolean;
  canEnd: boolean;
  /** The More sheet: the web harness and the tutorial. */
  onSheet: () => void;
  onBook: () => void;
  onHelp: () => void;
  onTutorial: () => void;
  onFeedback: () => void;
  onEnd: () => void;
}) {
  const [sound, setSound] = useSetting('sound');
  const [haptics, setHaptics] = useSetting('haptics');
  const dots = (
    <View style={[styles.more, { borderColor: colors.ink, backgroundColor: colors.surface }]} pointerEvents={NATIVE_MENUS && !inTutorial ? 'none' : 'auto'}>
      <Svg width={18} height={18} viewBox="0 0 24 24" aria-hidden>
        <Circle cx={12} cy={5} r={1.8} fill={colors.ink} />
        <Circle cx={12} cy={12} r={1.8} fill={colors.ink} />
        <Circle cx={12} cy={19} r={1.8} fill={colors.ink} />
      </Svg>
    </View>
  );
  let more;
  if (inTutorial || !NATIVE_MENUS) {
    more = (
      <Spot on={spotMore} colors={colors} radius={16}>
        <Pressable onPress={onSheet} accessibilityRole="button" accessibilityLabel="More" hitSlop={6}>
          {dots}
        </Pressable>
      </Spot>
    );
  } else {
    const on = (yes: boolean) => (yes ? ('on' as const) : ('off' as const));
    const actions: MenuAction[] = [
      {
        id: 'run',
        title: '',
        displayInline: true,
        subactions: [
          { id: 'book', title: 'Collection', image: 'books.vertical' },
          { id: 'help', title: 'How to play', image: 'questionmark.circle' },
          { id: 'tutorial', title: 'Replay tutorial', image: 'graduationcap' },
          { id: 'feedback', title: 'Send feedback', image: 'bubble.left' },
        ],
      },
      {
        id: 'settings',
        title: '',
        displayInline: true,
        subactions: [
          { id: 'sound', title: 'Sound', image: 'speaker.wave.2', state: on(sound) },
          { id: 'haptics', title: 'Haptics', image: 'iphone.radiowaves.left.and.right', state: on(haptics) },
        ],
      },
      {
        id: 'end',
        title: 'End run',
        image: 'flag.checkered',
        attributes: { destructive: true, disabled: !canEnd },
      },
    ];
    more = (
      <MenuView
        actions={actions}
        onPressAction={({ nativeEvent }) => {
          switch (nativeEvent.event) {
            case 'book':
              return onBook();
            case 'help':
              return onHelp();
            case 'tutorial':
              return onTutorial();
            case 'feedback':
              return onFeedback();
            case 'sound':
              setSound(!sound);
              // A sample of the sound you just turned on, as on the web.
              if (!sound) sfx('place');
              return;
            case 'haptics':
              return setHaptics(!haptics);
            case 'end':
              return Alert.alert('End this run?', 'Your score is banked as it stands.', [
                { text: 'Keep playing', style: 'cancel' },
                { text: 'End run', style: 'destructive', onPress: onEnd },
              ]);
          }
        }}
        testID="combine-more">
        <View accessible accessibilityRole="button" accessibilityLabel="More">
          {dots}
        </View>
      </MenuView>
    );
  }
  return (
    <View style={[styles.right, Platform.OS === 'web' && styles.webPad]}>
      <NowPlayingHeaderChip exclude="combine" compact />
      {more}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6, minHeight: 36 },
  titleText: { fontFamily: Fonts.bold, fontSize: 17 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  webPad: { paddingRight: 12 },
  more: { width: 32, height: 32, borderRadius: 16, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
});
