import { BottomSheet, RNHostView } from '@expo/ui';
import { useContext, createContext, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Svg, { Circle, Path } from 'react-native-svg';

import { Glow } from '@/components/glow';
import { Text } from '@/components/text';
import { Fonts, TileInk, type Palette } from '@/constants/theme';
import { useSetting, useSettings } from '@/lib/settings';

import { displayOrder, optionKeys, pickerId } from './choice-keys';
import type { CatalogItem, CombineTheme, CombineView, Mission, TutorialStep } from './api';
import { groupHistoryByLetter, groupHistoryByLevel, kindName, MISSION_EXAMPLES_LEAD, MISSION_EXAMPLES_SHOWN, missionNote } from './core';
import { cap, formatDuration, MISSIONS_PER_LEVEL, missionLabel, missionReward, pullBlocked, START_LIVES, turnsLeft, URGENT_TURNS, WIPE_UNLOCK_CHAPTER, missionSteps } from './format';
import { Lives } from './hud';
import { ManifestGrid, ManifestTile, ManifestTiles, NextDailyCountdown } from './manifest';
import { openSoundSheet } from './sound';
import { Spot } from './spot';
import { tierStyle, useTileLook } from './look';
import { LookOverlay, TileFace } from './tile';
import type { HelperMode, Result } from './use-combine-run';

/** Wait for the More sheet to go before the sound sheet comes up (two native sheets can't overlap). */
export const SOUND_SHEET_GAP_MS = 420;

/** A button in the board's style (the web's `.cbh`). */
export function CbButton({
  label,
  onPress,
  primary,
  disabled,
  colors,
  style,
  testID,
  a11y,
}: {
  label: string;
  /** The spoken label, when it says more than the button. */
  a11y?: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  colors: Palette;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.button,
        {
          borderColor: colors.ink,
          backgroundColor: primary ? colors.ink : pressed ? colors.soft : colors.surface,
          opacity: disabled ? 0.4 : 1,
        },
        style,
      ]}>
      <Text style={{ fontFamily: Fonts.bold, fontSize: 14, color: primary ? colors.bg : colors.ink }}>{label}</Text>
    </Pressable>
  );
}

/** A panel's header (T-0692, the unified panels): a kicker for where you
 *  are ("Pull · 2 left"), a sentence-case title, and a muted note only
 *  when it adds something. Every Combine panel opens with one. */
export function SheetHeader({ kicker, title, note, colors, center = false }: { kicker: string; title?: string; note?: string; colors: Palette; center?: boolean }) {
  const align = center ? ({ textAlign: 'center' } as const) : null;
  return (
    <View style={[styles.head, center && { alignItems: 'center' }]}>
      <Text variant="kicker" accessibilityRole="header" style={align}>
        {kicker}
      </Text>
      {title ? (
        <Text variant="heading" style={align}>
          {title}
        </Text>
      ) : null}
      {note ? (
        <Text variant="muted" style={[{ color: colors.muted }, align]}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

/** A section head inside a panel (T-0692): small mono caps on the left, a
 *  muted value on the right, a hairline under. Letters, times, levels. */
export function SectionHead({ label, value, colors }: { label: string; value?: string; colors: Palette }) {
  return (
    <View style={[styles.section, { borderBottomColor: colors.line }]}>
      <Text accessibilityRole="header" style={[styles.sectionK, { color: colors.ink }]}>
        {label}
      </Text>
      {value ? <Text style={[styles.sectionV, { color: colors.muted }]}>{value}</Text> : null}
    </View>
  );
}

/** The tutorial's coach card (T-0557) and the step it shows. A native sheet
 *  covers the screen, so a sheet shows the card at its own top, but only
 *  when the step is about that sheet (T-0601): an info step stays on the
 *  board, not in a menu the player opened on their own. Null outside the
 *  tutorial. */
export const SheetCoach = createContext<{ node: ReactNode; step: TutorialStep } | null>(null);

/** Which tutorial steps a sheet hosts. */
export type CoachMatch = (step: TutorialStep) => boolean;

/** The coach card, when the running step is one this sheet hosts. */
export function useSheetCoach(match?: CoachMatch): ReactNode {
  const ctx = useContext(SheetCoach);
  return ctx && match?.(ctx.step) ? ctx.node : null;
}

/** The steps each tutorial-facing sheet hosts. */
export const COACH = {
  helpers: (s) => s.menu != null || s.signal === 'pull-open',
  more: (s) => s.signal === 'book-open' || s.spot === 'book' || s.signal === 'look-open' || s.spot === 'look',
  look: (s) => s.signal === 'look-closed',
  history: (s) => s.hl.history.length > 0 || s.signal === 'card-open',
  recipes: (s) => s.signal === 'recipe-chip' || s.spot === 'recipes',
  choose: () => true,
  detail: (s) => s.signal === 'discovery-closed' || s.signal === 'card-open' || s.spot === 'discovery',
  book: () => true,
} satisfies Record<string, CoachMatch>;

export function Sheet({
  open,
  onClose,
  colors,
  label,
  snapPoints,
  dense = false,
  coach: coachFor,
  children,
}: {
  /** The tutorial steps this sheet shows the coach card for; none by default. */
  coach?: CoachMatch;
  /** Tighter padding (12 across, 8 down) for dense lists. */
  dense?: boolean;
  open: boolean;
  onClose: () => void;
  colors: Palette;
  label: string;
  /** Fixed heights (e.g. half, then full) for long, scrolling content; omitted, the sheet fits its content. */
  snapPoints?: ('half' | 'full' | { fraction: number })[];
  children: ReactNode;
}) {
  const coach = useSheetCoach(coachFor);
  const fitMax = useFitSheetMaxHeight();
  const [overflows, setOverflows] = useState(false);
  return (
    <BottomSheet isPresented={open} onDismiss={onClose} containerColor={colors.surface} snapPoints={snapPoints}>
      <RNHostView matchContents={snapPoints ? undefined : { vertical: true }}>
        {snapPoints ? (
          // flexGrow + a zero height, as @expo/ui's own sheet hosts its
          // content (T-0691): it fills the sheet's height without taking a
          // scrolling child's full content height, so the list scrolls. No
          // height cap (T-0699: T-0681's cap left a dead strip under the
          // list) and no bottom padding: a list pads its own end.
          <View style={[styles.sheet, dense && styles.sheetDense, styles.sheetFill]} accessibilityLabel={label} accessibilityViewIsModal onAccessibilityEscape={onClose}>
            {coach}
            {children}
          </View>
        ) : (
          // A sheet that fits its content is as tall as the content, and iOS
          // clips whatever passes the top of the screen, so the content
          // scrolls inside a box no taller than the screen (C47, T-0626). It
          // only scrolls when it overflows, so a short sheet drags as before.
          <View accessibilityLabel={label} accessibilityViewIsModal onAccessibilityEscape={onClose}>
            <ScrollView
              style={{ maxHeight: fitMax }}
              contentContainerStyle={[styles.sheet, dense && styles.sheetDense]}
              scrollEnabled={overflows}
              alwaysBounceVertical={false}
              showsVerticalScrollIndicator={overflows}
              keyboardShouldPersistTaps="handled"
              onContentSizeChange={(_, h) => setOverflows(h > fitMax + 0.5)}>
              {coach}
              {children}
            </ScrollView>
          </View>
        )}
      </RNHostView>
    </BottomSheet>
  );
}

/** Room above a content-fit sheet's content: the gap iOS leaves above the
 *  large detent, the grabber and the sheet's top edge. Generous on purpose
 *  (T-0636): if the cap is taller than what iOS really shows, content in
 *  between is clipped and can't scroll; a cap a little short only means the
 *  sheet scrolls a little sooner. */
const SHEET_CHROME = 72;

/** The tallest a content-fit sheet's content can be and still show its end:
 *  the window less the status bar, the home indicator and the sheet's own
 *  chrome (iOS's large detent stops under the status bar). */
function useFitSheetMaxHeight(): number {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return Math.max(240, Math.floor(height - insets.top - insets.bottom - SHEET_CHROME));
}

type HelperKey = 'hint' | 'swap' | 'undo' | 'wipe' | 'pull' | HelperMode;

/** Columns in the Helpers grid (T-0730). */
const HELPER_COLS = 4;
/** Space between Helpers tiles, across and down. */
const HELPER_GAP = 8;

/** A helper press longer than this shows its help, not uses it (T-0729). */
const SLOW_TAP_MS = 180;

/** The web's HelpersButton icons (24-unit strokes); the item card's action buttons use them too (T-0763). */
export const HELPER_ICON: Record<HelperKey, string> = {
  hint: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z',
  move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
  swap: 'M7 7h11l-3-3M17 17H6l3 3',
  clear: 'M14 6l4 4M12 8l6-6 4 4-6 6M13 11 4 20',
  shore: 'M4 20h16M6 20V11l6-6 6 6v9M9 20v-6h6v6',
  pluck: 'M12 3v10M9 10l3 3 3-3M5 15v5h14v-5',
  pull: 'M4 4h16v6H4zM8 10v4h8v-4M12 14v6M9 17l3 3 3-3',
  wipe: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  undo: 'M9 14l-5-5 5-5M4 9h10a6 6 0 0 1 0 12h-4',
  redraw: 'M5 4h10v16H5zM15 8h4v12h-8M8 9h4M8 13h4',
};

export function HelpersSheet({
  open,
  onClose,
  view,
  items,
  colors,
  onHelper,
  only = null,
}: {
  open: boolean;
  onClose: () => void;
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  onHelper: (k: HelperKey) => void;
  /** The tutorial's step: only this helper, marked; the rest locked. */
  only?: string | null;
}) {
  // The helper being explained: the one held last, or the tutorial's (T-0692).
  const [heldK, setHeld] = useState<HelperKey | null>(null);
  const held = heldK ?? only ?? null;
  // T-0729: closing forgets the explained helper, so its accent border never
  // reads as "in use" next time the sheet opens.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) setHeld(null);
  }
  // A press that lingers (someone reaching for the help text) explains the
  // helper instead of using it: only a quick tap uses it (T-0729).
  const pressedAt = useRef(0);
  // T-0735: every tile the same width, from the grid's measured width.
  // Flex shares in a native sheet were sized by each tile's name (the sheet
  // lays out before it knows its width), so tiles came out uneven.
  const [gridW, setGridW] = useState(0);
  const cellW = gridW > 100 ? Math.floor((gridW - HELPER_GAP * (HELPER_COLS - 1)) / HELPER_COLS) : 0;
  const holdFull = !view.hold.some((h) => h == null);
  const boardEmpty = !view.board.some((b) => b != null);
  const wipe = view.chapter >= WIPE_UNLOCK_CHAPTER;
  const anyHelper = view.swaps + view.clears + view.hints + view.mv + view.shore + view.pluck + view.pulls > 0;
  const pullable = view.history.some((id) => pullBlocked(view, items, id) == null);
  // label: the web's aria label where it names why a helper is off (T-0596).
  const rows: { k: HelperKey; name: string; what: string; count: number | null; off: boolean; label?: string }[] = [
    { k: 'hint', name: 'Hint', what: 'Point out a combo, new ones first. If nothing fits, it teaches a recipe.', count: view.hints, off: view.hints === 0 },
    { k: 'move', name: 'Move', what: 'Pick up a tile on the board and put it somewhere else. Not a turn.', count: view.mv, off: view.mv === 0 },
    { k: 'swap', name: 'Swap', what: 'Trade your three tiles for three new ones.', count: view.swaps, off: view.swaps === 0 },
    // T-0725: endless missions only (never the daily); a challenge can't be redrawn.
    ...(view.missions
      ? [
          {
            k: 'redraw' as const,
            name: 'Redraw',
            what: 'Trade a mission card for a new one. Not a turn.',
            count: view.redraws ?? 0,
            off: (view.redraws ?? 0) === 0 || !view.missions.some((m) => !m.challenge),
          },
        ]
      : []),
    { k: 'clear', name: 'Clear', what: 'Remove one tile from the board.', count: view.clears, off: view.clears === 0 },
    { k: 'shore', name: 'Shore', what: 'Anchor a crumbling tile. It won’t crumble again.', count: view.shore, off: view.shore === 0 },
    {
      // "Stash" to players (T-0596); the engine's action stays pluck-hold.
      k: 'pluck',
      name: 'Stash',
      what: 'Lift a tile off the board into your hold. Not a turn.',
      count: view.pluck,
      off: view.pluck === 0 || holdFull || boardEmpty,
      label:
        view.pluck === 0
          ? 'Stash used'
          : holdFull
            ? 'Stash unavailable — hold is full'
            : boardEmpty
              ? 'Stash unavailable — board is empty'
              : `Stash a tile into hold, ${view.pluck} left`,
    },
    {
      // Opens History to pick from (T-0596).
      k: 'pull',
      name: 'Pull',
      what: 'Bring anything you’ve had this game into your hold. Uses a turn.',
      count: view.pulls,
      off: view.pulls === 0 || holdFull || !pullable,
      label:
        view.pulls === 0
          ? 'Pull used'
          : holdFull
            ? 'Pull unavailable — hold is full'
            : !pullable
              ? 'Pull unavailable — nothing in your history can be pulled'
              : `Pull something you've had into hold, ${view.pulls} left`,
    },
    {
      k: 'wipe',
      name: 'Wipe',
      what: !wipe ? `Unlocks at level ${WIPE_UNLOCK_CHAPTER + 1}.` : anyHelper ? 'Wipe the board. Costs all your helpers.' : 'Needs at least one helper.',
      count: null,
      off: !wipe || !anyHelper,
    },
    { k: 'undo', name: 'Undo', what: 'Take back your last tile. Can’t undo past a new discovery.', count: view.undos, off: !view.canUndo },
  ];
  const heldRow = rows.find((r) => r.k === held) ?? null;
  // Rows of four, each tile a quarter of the measured grid (T-0700, T-0730,
  // T-0735): a percentage basis resolved before the sheet had a width, the
  // window's width is wider than an inset sheet, and flex shares were sized
  // by each tile's name.
  const shown = rows.map((r) => ({ ...r, off: r.off || (only != null && r.k !== only) }));
  // Four equal columns (T-0730): ten helpers in endless, nine in the daily;
  // the last row is padded with empty cells so every tile keeps its width.
  const gridRows: (typeof shown)[] = [];
  for (let i = 0; i < shown.length; i += HELPER_COLS) gridRows.push(shown.slice(i, i + HELPER_COLS));
  return (
    <Sheet open={open} onClose={onClose} colors={colors} label="Helpers" coach={COACH.helpers}>
      <SheetHeader kicker="Helpers" title="Use a helper" note="Hold a helper to see what it does." colors={colors} />
      {/* A grid with no descriptions, so the panel never scrolls (T-0692):
          a tap uses the helper, a hold says what it does in the line under
          the grid. Screen readers hear the description in the label. */}
      <View style={styles.helperGrid} onLayout={(e) => setGridW(e.nativeEvent.layout.width)}>
        {gridRows.map((row, i) => (
        <View key={i} style={styles.helperGridRow}>
        {row.map((r) => (
          <Pressable
            key={r.k}
            onPressIn={() => {
              pressedAt.current = Date.now();
            }}
            onPress={() => {
              if (Date.now() - pressedAt.current > SLOW_TAP_MS) return setHeld(r.k);
              if (r.off) return;
              setHeld(null);
              onClose();
              onHelper(r.k);
            }}
            onLongPress={() => setHeld(r.k)}
            delayLongPress={300}
            accessibilityRole="button"
            accessibilityLabel={r.label ?? `${r.name}. ${r.what}${r.count != null ? ` ${r.count} left.` : ''}`}
            accessibilityHint={r.off ? undefined : 'Hold to see what it does'}
            accessibilityState={{ disabled: r.off }}
            style={({ pressed }) => [
              styles.helperTile,
              // Until the grid is measured (one frame), share the row.
              cellW > 0 ? { width: cellW } : styles.helperFlex,
              { borderColor: only === r.k || held === r.k ? colors.accent : pressed ? colors.ink : colors.line, backgroundColor: colors.soft },
            ]}>
            {only === r.k ? <Glow color={colors.accent} radius={6} /> : null}
            <View style={[styles.helperFace, { opacity: r.off ? 0.4 : 1 }]}>
              <Svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke={colors.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <Path d={HELPER_ICON[r.k]} />
              </Svg>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontFamily: Fonts.bold, fontSize: 14, lineHeight: 18, color: colors.ink }}>{r.name}</Text>
            </View>
            {r.count != null ? <Text style={[styles.helperCount, { color: colors.muted, opacity: r.off ? 0.4 : 1 }]}>{r.count}</Text> : null}
          </Pressable>
        ))}
        </View>
        ))}
      </View>
      {/* T-0749: the hint sits under the title; the box keeps its room
          (so the sheet never jumps) but shows only once a helper is held. */}
      <View style={[styles.helperCaption, heldRow ? { backgroundColor: colors.soft } : null]} accessibilityLiveRegion="polite">
        {heldRow ? (
          <>
            <Text variant="kicker">{heldRow.count != null ? `${heldRow.name} · ${heldRow.count} left` : heldRow.name}</Text>
            <Text style={[styles.helperCaptionText, { color: colors.ink }]}>{heldRow.what}</Text>
          </>
        ) : null}
      </View>
    </Sheet>
  );
}

export function ModeSheet({
  open,
  onClose,
  themes,
  current,
  colors,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  themes: CombineTheme[];
  current: { mode: string; theme: string };
  colors: Palette;
  onPick: (mode: 'daily' | 'endless', theme: string) => void;
}) {
  const row = (key: string, title: string, detail: string, on: boolean, pick: () => void) => (
    <Pressable
      key={key}
      onPress={() => {
        onClose();
        if (!on) pick();
      }}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={`${title}. ${detail}`}
      style={({ pressed }) => [styles.row, { borderColor: on ? colors.accent : colors.line, backgroundColor: pressed ? colors.soft : 'transparent' }]}>
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ fontFamily: Fonts.bold, fontSize: 15, color: colors.ink }}>{title}</Text>
        <Text variant="muted" numberOfLines={2} style={{ fontSize: 12.5, lineHeight: 17 }}>
          {detail}
        </Text>
      </View>
      {on ? <Text style={{ color: colors.accent, fontFamily: Fonts.bold }}>✓</Text> : null}
    </Pressable>
  );
  return (
    <Sheet open={open} onClose={onClose} colors={colors} label="Choose a mode">
      <Text variant="kicker">Daily</Text>
      {row('daily', 'Daily', 'Today’s list: find every core item in the fewest turns.', current.mode === 'daily', () => onPick('daily', 'everything'))}
      <Text variant="kicker" style={{ marginTop: 6 }}>
        Endless
      </Text>
      {themes.map((t) =>
        row(
          t.code,
          t.label,
          t.description || `${t.memberCount} things`,
          current.mode === 'endless' && current.theme === t.code,
          () => onPick('endless', t.code),
        ),
      )}
    </Sheet>
  );
}

/** The web's More menu: sound and haptics, then the run (Collection, End
 *  run). Home and appearance are the app's own (tabs, system theme). */
export function MoreSheet({
  open,
  onClose,
  canEnd,
  colors,
  onEnd,
  onBook,
  onScores,
  onHelp,
  onTutorial,
  onFeedback,
  inTutorial = false,
  spotBook = false,
  spotLook = false,
  onLook,
}: {
  /** The tutorial's spotlight on Look (T-0807). */
  spotLook?: boolean;
  /** Open the Look sheet (after this one closes). */
  onLook: () => void;
  open: boolean;
  onClose: () => void;
  /** In the tutorial: no End run or Replay tutorial. */
  inTutorial?: boolean;
  /** The tutorial's spotlight on Collection. */
  spotBook?: boolean;
  canEnd: boolean;
  colors: Palette;
  onEnd: () => void;
  onBook: () => void;
  onScores: () => void;
  onHelp: () => void;
  /** Null until the tutorial is available. */
  onTutorial: (() => void) | null;
  onFeedback: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const settings = useSettings();
  const soundOn = settings.sound && (settings.music !== 'off' || settings.sfxPack !== 'off');
  const [haptics, setHaptics] = useSetting('haptics');
  const close = () => {
    setConfirm(false);
    onClose();
  };
  const toggle = (label: string, value: boolean, set: (v: boolean) => void) => (
    <View style={[styles.toggle, { borderColor: colors.ink, backgroundColor: colors.soft }]}>
      <Text style={{ flex: 1, fontFamily: Fonts.bold, fontSize: 15, color: colors.ink }}>{label}</Text>
      <Switch value={value} onValueChange={set} accessibilityLabel={label} trackColor={{ true: colors.accent }} />
    </View>
  );
  // The web's More menu rows: an icon in a small box, then the name.
  const row = (o: { label: string; icon: ReactNode; onPress: () => void; caution?: boolean; disabled?: boolean; a11y?: string; testID?: string }) => (
    <Pressable
      onPress={o.onPress}
      disabled={o.disabled}
      accessibilityRole="button"
      accessibilityLabel={o.a11y ?? o.label}
      testID={o.testID}
      style={({ pressed }) => [
        styles.menuRow,
        { borderColor: colors.ink, backgroundColor: pressed ? colors.line : colors.soft, opacity: o.disabled ? 0.4 : 1 },
      ]}>
      <View style={[styles.menuIcon, { backgroundColor: colors.surface }]}>{o.icon}</View>
      <Text style={{ fontFamily: Fonts.bold, fontSize: 16, color: o.caution ? colors.bad : colors.ink }}>{o.label}</Text>
    </Pressable>
  );
  const ic = (d: string, color = colors.ink, extra?: ReactNode) => (
    <Svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d={d} />
      {extra}
    </Svg>
  );
  return (
    <Sheet open={open} onClose={close} colors={colors} label="More" coach={COACH.more}>
      <Text style={[styles.menuK, { color: colors.ink }]}>More</Text>
      {confirm ? (
        <View style={{ gap: 10 }}>
          <Text style={{ fontFamily: Fonts.bold, fontSize: 16, color: colors.ink }}>End this game?</Text>
          <Text variant="muted">Your score is banked as it stands.</Text>
          <View style={styles.equalButtons}>
            <CbButton label="Keep playing" onPress={close} colors={colors} style={styles.flex1} />
            <CbButton
              label="End game"
              primary
              colors={colors}
              style={styles.flex1}
              testID="combine-end-confirm"
              onPress={() => {
                close();
                onEnd();
              }}
            />
          </View>
        </View>
      ) : (
        <>
          {/* sound entry: the web's More → Sound opens the Music and sound sheet (T-0575). */}
          {row({
            label: 'Sound',
            a11y: 'Music and sound settings',
            testID: 'combine-more-sound',
            onPress: () => {
              close();
              openSoundSheet(SOUND_SHEET_GAP_MS);
            },
            icon: ic('M4 9h4l5-4v14l-5-4H4z', colors.ink, <Path d={soundOn ? 'M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12' : 'M17 9l5 6M22 9l-5 6'} />),
          })}
          {/* Look (T-0797): how the tiles are drawn; the native menu has it beside Sound. */}
          <Spot on={spotLook} colors={colors} radius={6}>
            {row({
              label: 'Look',
              a11y: 'Tile look',
              testID: 'combine-more-look',
              onPress: () => {
                close();
                onLook();
              },
              icon: ic('M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'),
            })}
          </Spot>
          <View style={styles.toggles}>{toggle('Haptics', haptics, setHaptics)}</View>
          <View style={[styles.menuSep, { backgroundColor: colors.line }]} />
          <Spot on={spotBook} colors={colors} radius={6}>
            {row({ label: 'Collection', a11y: 'Open collection', testID: 'combine-more-book', onPress: onBook, icon: ic('M4 5c3-1 6-1 8 1v14c-2-2-5-2-8-1zM20 5c-3-1-6-1-8 1v14c2-2 5-2 8-1z') })}
          </Spot>
          {/* Outside the spotlight, so it keeps the sheet's 10pt gap (T-0601). */}
          {row({ label: 'Your scores', onPress: onScores, icon: ic('M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3') })}
          {inTutorial ? null : row({
            label: 'End game',
            a11y: 'End game and bank score',
            testID: 'combine-end',
            caution: true,
            disabled: !canEnd,
            onPress: () => setConfirm(true),
            icon: ic('M5 4h4v16H5zM13 4l7 8-7 8z', colors.bad),
          })}
          <View style={[styles.menuSep, { backgroundColor: colors.line }]} />
          {row({
            label: 'How to play',
            onPress: onHelp,
            icon: (
              <Svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke={colors.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <Circle cx={12} cy={12} r={9} />
                <Path d="M9.3 9.2a2.7 2.7 0 1 1 4.2 2.4c-1 .6-1.5 1.2-1.5 2.4" />
                <Circle cx={12} cy={17.2} r={0.9} fill={colors.ink} stroke="none" />
              </Svg>
            ),
          })}
          {onTutorial && !inTutorial ? row({ label: 'Replay tutorial', onPress: onTutorial, icon: ic('M8 5v14l11-7z') }) : null}
          {row({ label: 'Send feedback', onPress: onFeedback, icon: ic('M4 5h16v11H8l-4 4z') })}
        </>
      )}
    </Sheet>
  );
}

/** Missions and lives (endless), or today's list (daily): the web's Journey sheet, trimmed. */
export function JourneySheet({
  open,
  onClose,
  view,
  items,
  examples,
  facts,
  colors,
  onItem,
  onBook,
}: {
  open: boolean;
  onClose: () => void;
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  /** The server's mission id → known examples (T-0594). */
  examples?: Record<string, string[]>;
  /** The server's make-mission target id → fact (T-0610). */
  facts?: Record<string, string>;
  colors: Palette;
  onItem: (id: string) => void;
  /** Open the collection book (the web's More → Collection). */
  onBook: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} colors={colors} label="Journey">
      {view.missions ? (
        <MissionJourney key={open ? 'open' : 'closed'} view={view} items={items} examples={examples} facts={facts} colors={colors} onItem={onItem} />
      ) : view.manifest ? (
        <>
          <SheetHeader kicker="Daily" title="Today’s list" colors={colors} />
          <ManifestGrid ids={view.manifest} found={view.manifestFound} items={items} colors={colors} onItem={onItem} />
          {view.bonus && view.bonus.length > 0 ? (
            <>
              <SectionHead label="Bonus" value="Optional, harder, just for the stars" colors={colors} />
              <ManifestGrid ids={view.bonus} found={view.bonusFound} items={items} colors={colors} onItem={onItem} bonus />
            </>
          ) : null}
        </>
      ) : (
        <SheetHeader kicker="Journey" title={`Chapter ${view.chapter + 1}`} colors={colors} />
      )}
      <CbButton label="Collection" onPress={onBook} colors={colors} testID="combine-open-book" />
    </Sheet>
  );
}

/** The web's MissionJourney (JourneySheet.tsx, T-0610), at the web's
 *  measured sizes (.cbagesheet, .cbjmission, .cbjitem, .cbjchip, .cbjnav):
 *  the panel header (T-0692: "This game · Level N", missions to the next
 *  level) with the lives, a card per open mission, then the game's mission
 *  log and discoveries as pages inside the sheet ("‹ This game" goes back). */
function MissionJourney({
  view,
  items,
  examples,
  facts,
  colors,
  onItem,
}: {
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  examples?: Record<string, string[]>;
  facts?: Record<string, string>;
  colors: Palette;
  onItem: (id: string) => void;
}) {
  const [page, setPage] = useState<'main' | 'missions' | 'finds'>('main');
  const level = view.chapter + 1;
  const toNext = Math.max(0, MISSIONS_PER_LEVEL - view.levelProgress);
  const log = view.missionLog ?? [];
  const missed = log.filter((e) => !e.ok).length;
  const muted = { color: colors.muted };
  const ink = { color: colors.ink };

  if (page !== 'main') {
    return (
      <>
        <Pressable onPress={() => setPage('main')} accessibilityRole="button" accessibilityLabel="Back to this game" hitSlop={10} style={styles.jBack}>
          <Text style={[styles.jBackText, { color: colors.accent }]}>‹ This game</Text>
        </Pressable>
        {page === 'missions' ? (
          <>
            <SheetHeader kicker="This game" title="Missions" note={`${view.missionsDone} done${missed > 0 ? `, ${missed} missed` : ''}. Newest first.`} colors={colors} />
            <View style={styles.jLog} accessibilityRole="list">
              {[...log].reverse().map((e, i) => (
                <View key={i} style={[styles.jLogRow, { borderColor: colors.ink }]}>
                  <Text accessibilityLabel={e.ok ? 'Done' : 'Missed'} style={[styles.jMark, { color: e.ok ? colors.good : colors.bad }]}>
                    {e.ok ? '✓' : '✗'}
                  </Text>
                  <Text style={[styles.jLogText, ink]} numberOfLines={2}>
                    {cap(missionLabel({ id: 0, kind: e.kind, target: e.target, need: e.need, have: 0, reward: 0, helper: null, dealtAt: 0, turns: null }, items))}
                  </Text>
                  <Text style={[styles.jMeta, styles.shrink, muted]}>turn {e.at}</Text>
                </View>
              ))}
            </View>
          </>
        ) : (
          <>
            <SheetHeader
              kicker="This game"
              title="Discoveries"
              note={`${view.found.length} ${view.found.length === 1 ? 'thing' : 'things'} made for the first time. Tap one for details.`}
              colors={colors}
            />
            <View style={styles.jChips} accessibilityRole="list">
              {[...view.found].reverse().map((id) => {
                const it = items.get(id);
                return it ? <ItemChip key={id} item={it} colors={colors} onPress={() => onItem(id)} /> : null;
              })}
            </View>
          </>
        )}
      </>
    );
  }

  return (
    <>
      <View style={styles.headRow}>
        <View style={styles.shrink}>
          <SheetHeader
            kicker={`This game · Level ${level}`}
            title={`${toNext} more mission${toNext === 1 ? '' : 's'} to level ${level + 1}`}
            note={view.lives != null ? 'Run out of turns on one and you lose a life.' : undefined}
            colors={colors}
          />
        </View>
        {view.lives != null ? (
          <View style={styles.jLives} accessibilityLabel={`${view.lives} of ${START_LIVES} lives`}>
            <Lives lives={view.lives} colors={colors} size={9} />
            <Text style={[styles.jLivesText, muted]}>
              {view.lives} {view.lives === 1 ? 'life' : 'lives'}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={styles.jList}>
        {(view.missions ?? []).map((m) => (
          <MissionCard key={m.id} m={m} view={view} items={items} examples={examples?.[String(m.id)]} fact={m.target ? facts?.[m.target] : undefined} colors={colors} onItem={onItem} />
        ))}
        <NavRow label="Missions this game" meta={`${view.missionsDone} done${missed > 0 ? ` · ${missed} missed` : ''} ›`} disabled={log.length === 0} colors={colors} onPress={() => setPage('missions')} />
        <NavRow label="Discoveries this game" meta={`${view.found.length} ›`} disabled={view.found.length === 0} colors={colors} onPress={() => setPage('finds')} />
      </View>
    </>
  );
}

/** The web's .cbjnav button. */
function NavRow({ label, meta, disabled, colors, onPress }: { label: string; meta: string; disabled: boolean; colors: Palette; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${meta.replace(' ›', '')}`}
      style={({ pressed }) => [styles.jNav, { borderColor: colors.ink, backgroundColor: pressed ? colors.line : colors.surface, opacity: disabled ? 0.5 : 1 }]}>
      <Text style={[styles.jNavLabel, { color: colors.ink }]}>{label}</Text>
      <Text style={[styles.jMeta, styles.jMetaBold, styles.shrink, { color: colors.muted }]}>{meta}</Text>
    </Pressable>
  );
}

/** Manifest tiles in mission cards (T-0616): names inside, one row.
 *  56pt keeps a card short enough that three fit with the nav rows (T-0636). */
const MISSION_TILE_W = 56;
/** The gap between the make mission's tile and its text. */
const MISSION_TILE_GAP = 10;

/** The web's ItemChip (.cbjchip): a 40pt tile with its name under it. */
function ItemChip({ item, colors, onPress }: { item: CatalogItem; colors: Palette; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${cap(item.name)}. More about it`} style={({ pressed }) => [styles.jChip, { opacity: pressed ? 0.7 : 1 }]}>
      <TileFace item={item} size={40} label={false} />
      <Text style={[styles.jChipName, { color: colors.ink }]} numberOfLines={2}>
        {cap(item.name)}
      </Text>
    </Pressable>
  );
}

/** The web's MissionCard: name and reward, the turns-left bar (red near the
 *  end), then the make mission's item card (fact in two lines at most), or
 *  the kind / ship / fresh note with "Ones you know" chips. */
function MissionCard({
  m,
  view,
  items,
  examples,
  fact,
  colors,
  onItem,
}: {
  m: Mission;
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  examples?: string[];
  fact?: string;
  colors: Palette;
  onItem: (id: string) => void;
}) {
  const [tileH, setTileH] = useState(0);
  const left = turnsLeft(m, view.moves);
  const urgent = left != null && left <= URGENT_TURNS;
  const pct = left != null && m.turns ? Math.max(0, Math.min(100, Math.round((100 * left) / m.turns))) : 0;
  const muted = { color: colors.muted };
  const timeColor = { color: urgent ? colors.bad : colors.muted };
  let body: ReactNode = null;
  const target = m.kind === 'make' && m.target ? items.get(m.target) : undefined;
  if (target && m.target) {
    const id = m.target;
    // The tile carries the name; beside it, the kind and the fact. No
    // flex row and no measured width (T-0616, T-0627): the text is a plain
    // column indented by the tile, so it takes the card's width less the
    // tile at any text size, and the tile sits in the indent, centred, with
    // the block at least as tall as the tile.
    body = (
      <View style={[styles.jItem, { minHeight: tileH }]}>
        <View style={styles.jItemTile}>
          <View onLayout={(e) => setTileH(Math.ceil(e.nativeEvent.layout.height))}>
            <ManifestTile item={target} width={MISSION_TILE_W} colors={colors} onPress={() => onItem(id)} label={`${cap(target.name)}. More about it`} />
          </View>
        </View>
        <Text style={[styles.jMeta, muted]} numberOfLines={1}>
          {kindName(target)}
        </Text>
        {fact ? (
          <Text style={[styles.jFact, muted]} numberOfLines={2}>
            {fact}
          </Text>
        ) : null}
      </View>
    );
  } else if (m.kind === 'kind' || m.kind === 'ship' || m.kind === 'fresh') {
    const shown =
      m.kind === 'fresh'
        ? []
        : (examples ?? []).slice(0, MISSION_EXAMPLES_SHOWN).flatMap((id) => {
            const it = items.get(id);
            return it ? [{ id, it }] : [];
          });
    const note = missionNote(m);
    body = (
      <>
        {note ? (
          <Text style={[styles.missionNote, muted]}>
            {note}
            {shown.length > 0 ? MISSION_EXAMPLES_LEAD : ''}
          </Text>
        ) : null}
        {shown.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.jRow}
            accessibilityRole="list"
            accessibilityLabel="Ones you know">
            {shown.map(({ id, it }) => (
              <ManifestTile key={id} item={it} width={MISSION_TILE_W} colors={colors} onPress={() => onItem(id)} label={`${cap(it.name)}. More about it`} />
            ))}
          </ScrollView>
        ) : null}
      </>
    );
  }
  return (
    <View style={[styles.jCard, { borderColor: urgent ? colors.bad : colors.ink, backgroundColor: colors.surface }]}>
      {/* Wraps rather than overflows: at large text sizes the reward drops under the name (T-0627). */}
      <View style={styles.jTop}>
        <Text style={[styles.jTitle, { color: colors.ink }]}>{cap(missionLabel(m, items))}</Text>
        <Text style={[styles.jMeta, styles.shrink, muted]}>{missionReward(m)}</Text>
      </View>
      {/* T-0839: a target several makes away says how many. */}
      {missionSteps(m) ? <Text style={[styles.jMeta, muted]}>{missionSteps(m)}</Text> : null}
      {left != null ? (
        <View style={styles.jTime}>
          <View style={[styles.jBar, { borderColor: urgent ? colors.bad : colors.ink }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={{ width: `${pct}%`, height: '100%', backgroundColor: urgent ? colors.bad : colors.ink }} />
          </View>
          <Text style={[styles.jMeta, styles.shrink, timeColor]}>
            {m.need > 1 ? `${m.have}/${m.need} · ` : ''}
            {left} turn{left === 1 ? '' : 's'} left
          </Text>
        </View>
      ) : m.need > 1 ? (
        <Text style={[styles.jMeta, muted]}>
          {m.have}/{m.need}
        </Text>
      ) : null}
      {body}
    </View>
  );
}

/** The web's HistorySheet (T-0394): everything the game has had: A–Z
 *  under letter heads (T-0692), Newest as one list, most recent first
 *  (T-0701), or (endless, T-0580) under the level it was first had at. No search: the groups do that job. Browsing is just looking: an
 *  item opens its detail card. Opened from the Pull helper (`pick`,
 *  T-0596), a tap pulls that item into the hold instead; ones that can't
 *  come back are locked. A long history opens full height and scrolls. */
export function HistorySheet({
  open,
  onClose,
  view,
  items,
  colors,
  onItem,
  pick = false,
  only = null,
}: {
  open: boolean;
  onClose: () => void;
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  onItem: (id: string) => void;
  /** Pull's pick mode: tap a tile to pull it. */
  pick?: boolean;
  /** The tutorial's step: only these items can be tapped; the rest are locked. */
  only?: string[] | null;
}) {
  const [sort, setSort] = useState<'az' | 'newest' | 'level'>('az');
  const insets = useSafeAreaInsets();
  // T-0580: the Level sort is endless only (the daily has no levels).
  const levels = view.mode === 'endless';
  const by = sort === 'level' && !levels ? 'az' : sort;
  const made = new Set(view.found);
  const list = view.history.flatMap((id) => {
    const it = items.get(id);
    return it ? [{ ...it, id }] : [];
  });
  // Newest is one list, most recent first, with no heads (T-0701).
  const groups: { label: string | null; items: typeof list }[] =
    by === 'level'
      ? groupHistoryByLevel(list, view.historyLevel)
      : by === 'newest'
        ? [{ label: null, items: list.slice().reverse() }]
        : groupHistoryByLetter(list);
  const long = view.history.length > HISTORY_FIT_MAX;
  const segs: readonly (readonly ['az' | 'newest' | 'level', string])[] = [
    ['az', 'A–Z'],
    ['newest', 'Newest'],
    ...(levels ? ([['level', 'Level']] as const) : []),
  ];
  const tiles = (
    <View style={styles.histGroups}>
      {groups.map((g) => (
        <View key={g.label ?? 'all'} style={styles.histGroup}>
          {g.label ? <SectionHead label={g.label} value={`${g.items.length} ${g.items.length === 1 ? 'thing' : 'things'}`} colors={colors} /> : null}
          <ManifestTiles label={g.label ? `History items, ${g.label}` : 'History items, most recent first'}>
            {(w) =>
              g.items.map((it) => {
                const n = view.madeCounts[it.id] ?? 1;
                const wasMade = made.has(it.id);
                const blocked = pick ? pullBlocked(view, items, it.id) : null;
                const name = cap(it.name);
                return (
                  <ManifestTile
                    key={it.id}
                    item={it}
                    width={w}
                    colors={colors}
                    onPress={() => onItem(it.id)}
                    label={
                      pick
                        ? blocked === 'finished'
                          ? `${name}, finished: can't be pulled`
                          : blocked
                            ? `${name}, already in play: can't be pulled`
                            : `Pull ${name} into your hold`
                        : `${name}${wasMade ? `, made this game${n > 1 ? ` ×${n}` : ''}` : ''}. Show details`
                    }
                    count={wasMade ? n : 0}
                    ring={only?.includes(it.id) ?? false}
                    locked={blocked != null || (only != null && !only.includes(it.id))}
                  />
                );
              })
            }
          </ManifestTiles>
        </View>
      ))}
    </View>
  );
  return (
    <Sheet open={open} onClose={onClose} colors={colors} label={pick ? 'Pull' : 'History'} coach={COACH.history} snapPoints={long ? ['full'] : undefined}>
      <SheetHeader kicker={pick ? `Pull · ${view.pulls} left` : 'History'} title={pick ? 'Pick something to pull into your hold' : 'Everything you’ve had this game'} colors={colors} />
      <View style={[styles.seg, { borderColor: colors.ink }]} accessibilityRole="radiogroup" accessibilityLabel="Sort your history">
        {segs.map(([k, label], i) => (
          <Pressable
            key={k}
            onPress={() => setSort(k)}
            accessibilityRole="radio"
            accessibilityState={{ checked: by === k }}
            style={[styles.segBtn, i > 0 && { borderLeftWidth: 1.5, borderLeftColor: colors.ink }, { backgroundColor: by === k ? colors.ink : colors.surface }]}>
            <Text variant="mono" style={{ fontSize: 11, letterSpacing: 0.4, textTransform: 'uppercase', color: by === k ? colors.bg : colors.ink }}>
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
      {/* A short list rides the sheet's own scroll (T-0626); a long one, in
          a full-height sheet, scrolls in the space left, with room past its
          last row for the home indicator. */}
      {long ? (
        <ScrollView style={styles.fill} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
          {tiles}
        </ScrollView>
      ) : (
        tiles
      )}
    </Sheet>
  );
}

/** Past this many things, History and Pull open full height and scroll. */
const HISTORY_FIT_MAX = 16;

/** The engine is waiting for a choice: shown over the board, not dismissable unless cancellable. */
/** A tile's pictogram alone, small (the web's `.ic` in a chip or option). */
function Picto({ item, size }: { item: CatalogItem; size: number }) {
  return <TileFace item={item} size={size} label={false} bare style={styles.bare} />;
}

/**
 * The web's ChoicePicker (CombineBoard's `.cbchoose`), in a bottom sheet
 * (D21). Both kinds: "which recipe" (each option its ingredients → the
 * output, "?" until known) and "which output" (tier-filled cards, a dashed
 * "?" for anything not yet known, ×N if made this run). The server sends
 * the options in the engine's order (this run's finds first, the rest
 * shuffled by the run) and only names what the player knows. A promote
 * picker has Cancel, which takes the promote back; the others must be
 * answered, so swiping the sheet away brings it straight back.
 */
export function ChoiceSheet({
  open,
  onClose,
  view,
  items,
  colors,
  onChoose,
  onCancel,
}: {
  open: boolean;
  onClose: () => void;
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  onChoose: (i: number) => void;
  onCancel: () => void;
}) {
  const tl = useTileLook();
  const c = view.choosing;
  // The cards keep the order they opened in (T-0664): the server's answer
  // can reorder the hidden options the phone guessed, and cards jumping
  // under a finger pick the wrong one. Later lists are laid out in the first
  // order; each card still passes its live index.
  const [first, setFirst] = useState<{ id: string; keys: string[] } | null>(null);
  const keys = c ? optionKeys(c.options) : [];
  const id = c ? pickerId(c) : '';
  // A new picker: remember its order (set during render, React's pattern
  // for state that follows a prop): unknown options first, shuffled, then
  // the known ones A–Z (T-0680).
  if (c && first?.id !== id) setFirst({ id, keys: displayOrder(c.options, (x) => items.get(x)?.name) });
  else if (!c && first) setFirst(null);
  const rank = new Map((first?.id === id ? first.keys : keys).map((k, i) => [k, i]));
  const order = keys
    .map((k, i) => ({ k, i }))
    .sort((a, b) => (rank.get(a.k) ?? 1e6 + a.i) - (rank.get(b.k) ?? 1e6 + b.i))
    .map((x) => x.i);
  // Output cards are quarters of the sheet's row (T-0668), so four always
  // fit whatever the sheet's inset; never measured, so they can't jump or
  // flash while it opens (T-0662). cardW is only an estimate, for the icon
  // and for whether the picker scrolls.
  const { width: screenW } = useWindowDimensions();
  const GAP = 10;
  const cardW = Math.min(88, Math.floor((screenW - 44 - 3 * GAP) / 4));
  // A picker taller than the screen (a promote can offer dozens) opens at
  // full height and scrolls, rather than the sheet measuring all of it to
  // fit (T-0648; the spec's sheet sizing, §2).
  const fitMax = useFitSheetMaxHeight();
  const rows = c ? (c.kind === 'ingredients' ? c.options.length : Math.ceil(c.options.length / 4)) : 0;
  const long = c != null && rows * ((c.kind === 'ingredients' ? 52 : cardW) + GAP) + 170 > fitMax;
  const scroll = (grid: ReactNode) =>
    long ? (
      <ScrollView style={styles.fill} contentContainerStyle={styles.chooseScroll} showsVerticalScrollIndicator>
        {grid}
      </ScrollView>
    ) : (
      grid
    );
  const unk = { borderStyle: 'dashed' as const, borderColor: colors.accent, backgroundColor: `${colors.accent}1F` };
  const chip = (it: CatalogItem | undefined, key: string) =>
    it ? (
      <View key={key} style={[styles.chip, { backgroundColor: tierStyle(tl, it.tier).fill, borderColor: tierStyle(tl, it.tier).edge }]}>
        <LookOverlay look={tl} tier={it.tier} unit={20} />
        <Picto item={it} size={20} />
        <Text style={[styles.chipName, { color: tierStyle(tl, it.tier).ink }]}>{cap(it.name)}</Text>
      </View>
    ) : (
      <View key={key} style={[styles.chip, unk]} accessibilityLabel="Unknown item">
        <Text style={[styles.unkSmall, { color: colors.accent }]}>?</Text>
      </View>
    );
  return (
    <Sheet
      open={open && c != null}
      onClose={onClose}
      colors={colors}
      label={c?.kind === 'ingredients' ? 'Pick which recipe to combine' : 'Pick what to make'}
      coach={COACH.choose}
      snapPoints={long ? ['full'] : undefined}>
      {c ? (
        <>
          <SheetHeader
            kicker="Pick one"
            title={c.kind === 'ingredients' ? 'Which recipe?' : 'Which did you make?'}
            note={c.kind === 'ingredients' ? 'These tiles could combine more than one way.' : 'These make more than one thing.'}
            colors={colors}
            center
          />
          {scroll(
          <View
            style={[
              styles.opts,
              // Quarters of the sheet's own width (T-0668): exactly four to a
              // row whatever its padding, with nothing measured.
              c.kind !== 'ingredients' && { gap: 0, marginHorizontal: -GAP / 2, justifyContent: c.options.length > 4 ? 'flex-start' : 'center' },
              c.kind === 'ingredients' && styles.optRows,
            ]}>
            {order.map((i) => {
              const o = c.options[i];
              const out = o.out ? items.get(o.out) : undefined;
              if (c.kind === 'ingredients') {
                const names = o.all.map((x) => cap(items.get(x)?.name ?? '?')).join(' + ');
                return (
                  <Pressable
                    key={i}
                    onPress={() => onChoose(i)}
                    accessibilityRole="button"
                    accessibilityLabel={`Combine ${names} to make ${out ? cap(out.name) : 'an unknown item'}`}
                    style={({ pressed }) => [styles.optIng, { borderColor: TileInk, backgroundColor: colors.surface }, pressed && styles.pressed]}>
                    {o.all.map((x, j) => (
                      <View key={`${x}-${j}`} style={styles.ingPart}>
                        {j > 0 ? <Text style={[styles.op, { color: colors.muted }]}>+</Text> : null}
                        {chip(items.get(x), `${x}-${j}`)}
                      </View>
                    ))}
                    <Text style={[styles.op, { color: colors.muted, marginHorizontal: 2 }]}>→</Text>
                    {chip(out, 'out')}
                  </Pressable>
                );
              }
              const made = o.out ? (view.madeCounts?.[o.out] ?? 0) : 0;
              return (
                <View key={i} style={[styles.optCell, { padding: GAP / 2 }]}>
                <Pressable
                  onPress={() => onChoose(i)}
                  accessibilityRole="button"
                  accessibilityLabel={out ? `${cap(out.name)}${made > 0 ? `, made ${made} time${made === 1 ? '' : 's'} this game` : ''}` : 'Unknown item'}
                  style={({ pressed }) => [
                    styles.opt,
                    styles.optSquare,
                    out ? { backgroundColor: tierStyle(tl, out.tier).fill, borderColor: tierStyle(tl, out.tier).edge } : [unk, styles.flat],
                    made > 0 && { opacity: 0.72 },
                    pressed && styles.pressed,
                  ]}>
                  {out ? (
                    <>
                      <LookOverlay look={tl} tier={out.tier} unit={cardW} />
                      <Picto item={out} size={Math.min(44, Math.round(cardW * 0.46))} />
                      <Text style={[styles.optName, { color: tierStyle(tl, out.tier).ink }]} numberOfLines={2}>
                        {cap(out.name)}
                      </Text>
                    </>
                  ) : (
                    <Text style={[styles.unkBig, { color: colors.accent }]}>?</Text>
                  )}
                  {made > 0 ? (
                    <View style={[styles.madeBadge, { backgroundColor: colors.ink }]}>
                      <Text style={[styles.madeText, { color: colors.bg }]}>×{made}</Text>
                    </View>
                  ) : null}
                </Pressable>
                </View>
              );
            })}
          </View>,
          )}
          {/* C46: no Cancel button; swiping the sheet away cancels (onClose). */}
        </>
      ) : null}
    </Sheet>
  );
}

/** The end-of-run card (the web's GameOverCard), as a sheet. */
export function ResultSheet({
  open,
  onClose,
  result,
  items,
  themeName,
  signedIn,
  colors,
  onShare,
  onPlayAgain,
  headStarts = [],
  onPlayFrom,
}: {
  /** Levels above 1 a new endless game may start at (T-0723). */
  headStarts?: number[];
  onPlayFrom?: (level: number) => void;
  open: boolean;
  onClose: () => void;
  result: Result | null;
  items: ReadonlyMap<string, CatalogItem>;
  themeName: string;
  signedIn: boolean;
  colors: Palette;
  onShare: () => void;
  onPlayAgain: () => void;
}) {
  if (!result) return null;
  const s = result.final;
  const daily = s.mode === 'daily';
  const manifest = s.manifest ?? [];
  const won = daily && manifest.length > 0 && s.manifestFound.length >= manifest.length;
  const levels = s.missions != null;
  const made = Object.values(s.madeCounts).reduce((a, b) => a + b, 0);
  const top = Object.entries(s.madeCounts)
    .filter(([id, n]) => n > 0 && items.has(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  const known = s.found.filter((id) => items.has(id));
  // The newest eight, two rows of tiles (T-0677).
  const shownFound = known.slice(-8).reverse();
  const hiddenFound = known.length - shownFound.length;
  const rank = result.rank;
  const from = s.startLevel && s.startLevel > 1 ? `, from level ${s.startLevel},` : '';
  const progression = levels ? `Level ${s.chapter + 1}${from} with ${s.missionsDone} mission${s.missionsDone === 1 ? '' : 's'} done` : `Chapter ${s.chapter + 1}`;
  const turns = (n: number) => `${n} turn${n === 1 ? '' : 's'}`;
  const rankPos = !signedIn || !result.handle ? 'Sign in' : rank === 'loading' ? '…' : rank && typeof rank === 'object' ? `#${rank.position}` : '—';
  const rankText = !signedIn || !result.handle
    ? 'set handle to rank'
    : rank && typeof rank === 'object'
      ? `of ${rank.total} today`
      : rank === 'loading'
        ? 'ranking'
        : 'rank unavailable';
  // The web's GameOverCard, same order and copy.
  return (
    <BottomSheet isPresented={open} onDismiss={onClose} containerColor={colors.surface} snapPoints={['full']}>
      <RNHostView matchContents={{ vertical: false }}>
        <ScrollView contentInsetAdjustmentBehavior="never" contentContainerStyle={[styles.sheet, styles.resSheet]} accessibilityLabel="Game over" testID="combine-result">
          <Text style={[styles.resK, { color: colors.ink }]}>
            {daily ? `${won ? 'Daily complete' : 'Daily stopped'} · ${s.daily}` : s.daily ? `Daily game · ${s.daily}` : s.lives === 0 ? 'Out of lives' : s.board.every((b) => b != null) ? 'Board full' : s.score > 0 ? 'Game banked' : 'Game ended'}
          </Text>
          <Text style={[styles.resBig, { color: colors.ink }]} testID="combine-result-score">
            {s.score.toLocaleString('en')}
          </Text>
          <Text style={[styles.resSub, { color: colors.muted }]}>
            {daily
              ? manifest.length > 0
                ? won
                  ? `Found every item in ${turns(s.moves)}.`
                  : `${s.manifestFound.length} / ${manifest.length} items found in ${turns(s.moves)}. The board ran out.`
                : `${s.found.length} discover${s.found.length === 1 ? 'y' : 'ies'} in ${s.moves} turns. The board ran out.`
              : result.newBest
                ? `You reached ${progression}.`
                : result.best > s.score
                  ? `${(result.best - s.score).toLocaleString('en')} short of your best of ${result.best.toLocaleString('en')}.`
                  : `You reached ${progression}.`}
          </Text>
          {!daily && result.newBest ? (
            <View style={[styles.bestBadge, { backgroundColor: colors.accent }]} accessibilityLabel="A new best">
              <Text style={[styles.bestText, { color: colors.bg }]}>★ New best</Text>
            </View>
          ) : null}
          {daily ? (
            <View style={[styles.rankRow, { borderColor: colors.ink, backgroundColor: colors.surface }]}>
              <Text style={[styles.rankPos, { color: colors.ink }]}>{rankPos}</Text>
              <Text numberOfLines={1} style={{ flex: 1, fontSize: 12, color: colors.muted }}>
                {rankText}
              </Text>
            </View>
          ) : null}
          <View style={styles.cb3}>
            {(daily
              ? [
                  [String(s.moves), 'turns'],
                  [manifest.length ? `${s.manifestFound.length} / ${manifest.length}` : String(s.found.length), manifest.length ? 'found' : 'discoveries'],
                  [result.durationMs != null ? formatDuration(result.durationMs) : '—', 'time'],
                ]
              : levels
                ? [
                    [`Level ${s.chapter + 1}`, 'reached'],
                    [String(s.missionsDone), 'missions done'],
                    [String(s.found.length), 'new discoveries'],
                  ]
                : [
                    [`Chapter ${s.chapter + 1}`, 'reached'],
                    [String(made), 'things made'],
                    [String(s.found.length), 'new discoveries'],
                  ]
            ).map(([v, k]) => (
              <View key={k} style={[styles.cb3Cell, { borderColor: colors.ink, backgroundColor: colors.surface }]}>
                <Text numberOfLines={1} style={[styles.cb3V, { color: colors.ink }]}>
                  {v}
                </Text>
                <Text style={{ fontSize: 11.5, color: colors.ink }}>{k}</Text>
              </View>
            ))}
          </View>
          {!daily && top.length > 0 ? (
            <>
              <Text style={[styles.resSub, { color: colors.muted, marginTop: 4 }]}>
                Most made{levels ? ` · ${made.toLocaleString('en')} things made in all` : ''}
              </Text>
              {/* The daily list's tiles (T-0677): names inside, ×N in the corner. */}
              <ManifestTiles label="Most made" cols={3} center>
                {(w) =>
                  top.map(([id, n]) => (
                    <ManifestTile key={id} item={items.get(id)!} width={w} colors={colors} count={n} label={`${cap(items.get(id)!.name)} · made ${n}`} />
                  ))
                }
              </ManifestTiles>
            </>
          ) : null}
          {manifest.length > 0 ? (
            <>
              <Text style={[styles.resSub, { color: colors.muted, marginTop: 4 }]}>Manifest</Text>
              <ManifestGrid ids={manifest} found={s.manifestFound} items={items} colors={colors} mode="end" />
              {s.bonus && s.bonus.length > 0 ? (
                <>
                  <Text style={[styles.resSub, { color: colors.muted, marginTop: 4 }]}>
                    Bonus — {s.bonusFound.length} of {s.bonus.length}
                  </Text>
                  <ManifestGrid ids={s.bonus} found={s.bonusFound} items={items} colors={colors} mode="end" bonus />
                </>
              ) : null}
            </>
          ) : known.length > 0 ? (
            <>
              <Text style={[styles.resSub, { color: colors.muted, marginTop: 4 }]}>New discoveries{hiddenFound > 0 ? ' · newest first' : ''}</Text>
              <ManifestTiles label="New discoveries" center>
                {(w) => shownFound.map((id) => <ManifestTile key={id} item={items.get(id)!} width={w} colors={colors} label={cap(items.get(id)!.name)} />)}
              </ManifestTiles>
              {hiddenFound > 0 ? (
                <Text style={[styles.resSub, { color: colors.muted }]}>and {hiddenFound.toLocaleString('en')} more</Text>
              ) : null}
            </>
          ) : null}
          {result.discovered ? (
            <Text style={[styles.resSub, { color: colors.muted }]}>
              {result.discovered.got} of {result.discovered.total} things discovered in {result.discovered.theme} so far.
            </Text>
          ) : null}
          {daily ? <NextDailyCountdown colors={colors} /> : null}
          <View style={styles.equalButtons}>
            <CbButton label="Share" onPress={onShare} colors={colors} style={styles.flex1} />
            <CbButton label={s.daily ? 'Play endless' : 'Play again'} onPress={onPlayAgain} colors={colors} style={styles.flex1} testID="combine-play-again" />
          </View>
          {!s.daily && levels && headStarts.length > 0 && onPlayFrom ? (
            <>
              <Text style={[styles.resSub, { color: colors.muted, marginTop: 4 }]}>Or start at a level you’ve reached</Text>
              <View style={styles.equalButtons}>
                {headStarts.slice(-3).map((l) => (
                  <CbButton key={l} label={`Level ${l}`} a11y={`New game from level ${l}`} onPress={() => onPlayFrom(l)} colors={colors} style={styles.flex1} />
                ))}
              </View>
            </>
          ) : null}
        </ScrollView>
      </RNHostView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  // iOS already leaves the home indicator's inset under a sheet (T-0699).
  sheet: { padding: 20, paddingBottom: 8, gap: 10 },
  fill: { flex: 1 },
  sheetFill: { flexGrow: 1, height: 0, paddingBottom: 0 },
  chooseScroll: { paddingBottom: 12 },
  sheetDense: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 16, gap: 6 },
  button: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderWidth: 1.5,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttons: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderWidth: 1.5,
    borderRadius: 6,
  },
  count: { fontFamily: Fonts.monoMedium, fontSize: 15, minWidth: 24, textAlign: 'right' },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  missionNote: { fontSize: 12.5, lineHeight: 17.5 },
  // The web's measured sizes at 390 (T-0610): .cbagesheet, .cbjmission, .cbjitem, .cbjchip, .cbjnav.
  jLives: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  jLivesText: { fontFamily: Fonts.mono, fontSize: 11, lineHeight: 16.5, letterSpacing: 0.44, textTransform: 'uppercase' },
  jList: { gap: 5 },
  jCard: { borderWidth: 1.5, borderRadius: 4, paddingVertical: 6, paddingHorizontal: 10, gap: 4 },
  // Rows of text wrap instead of overflowing: the name grows from its own
  // width and shrinks to the line, so a long one takes a line of its own (T-0627).
  jTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 10 },
  jTitle: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontFamily: Fonts.bold, fontSize: 14, lineHeight: 21 },
  shrink: { flexShrink: 1, minWidth: 0 },
  jMeta: { fontFamily: Fonts.mono, fontSize: 10.5, lineHeight: 15.75, letterSpacing: 0.42, textTransform: 'uppercase' },
  jMetaBold: { fontFamily: Fonts.monoMedium },
  jTime: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  jBar: { flex: 1, minWidth: 24, height: 8, borderWidth: 1, borderRadius: 3, overflow: 'hidden' },
  jItem: { alignSelf: 'stretch', justifyContent: 'center', gap: 2, paddingLeft: MISSION_TILE_W + MISSION_TILE_GAP },
  jItemTile: { position: 'absolute', left: 0, top: 0, bottom: 0, justifyContent: 'center' },
  jFact: { fontFamily: Fonts.body, fontSize: 12, lineHeight: 16.2 },
  jChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  jRow: { flexDirection: 'row', gap: 6, paddingRight: 2 },
  jChip: { width: 58, alignItems: 'center', gap: 3 },
  jChipName: { fontFamily: Fonts.body, fontSize: 10.5, lineHeight: 12, textAlign: 'center' },
  jNav: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 10, paddingVertical: 8, paddingHorizontal: 10, borderWidth: 1.5, borderRadius: 4 },
  jNavLabel: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontFamily: Fonts.bold, fontSize: 13 },
  jBack: { alignSelf: 'flex-start' },
  jBackText: { fontFamily: Fonts.bold, fontSize: 13 },
  jLog: { gap: 4 },
  jLogRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderWidth: 1.5, borderRadius: 4 },
  jMark: { width: 18, textAlign: 'center', fontFamily: Fonts.bold, fontSize: 13 },
  jLogText: { flex: 1, fontFamily: Fonts.body, fontSize: 13 },
  resSheet: { alignItems: 'center', gap: 12 },
  rankRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, alignSelf: 'stretch', paddingVertical: 10, paddingHorizontal: 14, borderWidth: 1.5, borderRadius: 3 },
  rankPos: { fontFamily: Fonts.monoMedium, fontSize: 28, lineHeight: 30 },
  cb3: { flexDirection: 'row', gap: 8, alignSelf: 'stretch' },
  cb3Cell: { flex: 1, minWidth: 0, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 4, borderWidth: 1.5, borderRadius: 3 },
  cb3V: { fontFamily: Fonts.monoMedium, fontSize: 20, lineHeight: 26 },
  menuK: { fontFamily: Fonts.monoMedium, fontSize: 11, letterSpacing: 0.9, textTransform: 'uppercase', textAlign: 'center' },
  toggles: { flexDirection: 'row', gap: 8 },
  toggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderRadius: 6, paddingVertical: 8, paddingHorizontal: 12 },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1.5, borderRadius: 6, paddingVertical: 10, paddingHorizontal: 8 },
  menuIcon: { width: 32, height: 32, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  menuSep: { height: 1.5, marginVertical: 2 },
  resK: { fontFamily: Fonts.monoMedium, fontSize: 11, letterSpacing: 0.9, textTransform: 'uppercase', textAlign: 'center' },
  resBig: { fontFamily: Fonts.monoMedium, fontSize: 52, lineHeight: 54, textAlign: 'center' },
  resSub: { fontSize: 13.5, textAlign: 'center' },
  bestBadge: { alignSelf: 'center', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 4, marginTop: -2 },
  bestText: { fontFamily: Fonts.monoMedium, fontSize: 12, letterSpacing: 1, textTransform: 'uppercase' },
  equalButtons: { flexDirection: 'row', gap: 8, alignSelf: 'stretch' },
  flex1: { flex: 1 },
  seg: { flexDirection: 'row', borderWidth: 1.5, borderRadius: 4, overflow: 'hidden' },
  segBtn: { flex: 1, minHeight: 36, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  histGroups: { gap: 16 },
  histGroup: { gap: 10 },
  head: { gap: 4 },
  section: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 6 },
  sectionK: { fontFamily: Fonts.monoMedium, fontSize: 11, lineHeight: 16, letterSpacing: 1, textTransform: 'uppercase' },
  sectionV: { fontFamily: Fonts.body, fontSize: 12.5, lineHeight: 16 },
  helperGrid: { gap: HELPER_GAP, alignSelf: 'stretch' },
  helperGridRow: { flexDirection: 'row', gap: HELPER_GAP },
  // Width set from the measured grid (T-0735): every tile the same size.
  helperFlex: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  helperTile: { height: 80, borderWidth: 1.5, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  helperFace: { alignItems: 'center', gap: 6 },
  helperCount: { position: 'absolute', top: 6, right: 8, fontFamily: Fonts.monoMedium, fontSize: 12 },
  helperCaption: { minHeight: 64, borderRadius: 6, paddingVertical: 10, paddingHorizontal: 12, gap: 2, justifyContent: 'center' },
  helperCaptionText: { fontFamily: Fonts.body, fontSize: 14, lineHeight: 20 },
  bare: { borderWidth: 0, backgroundColor: 'transparent', boxShadow: 'none', paddingHorizontal: 0 },
  opts: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, padding: 2, alignSelf: 'stretch' },
  optRows: { flexDirection: 'column', alignItems: 'stretch' },
  opt: {
    width: 76,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 7,
    paddingHorizontal: 4,
    borderWidth: 2,
    borderColor: TileInk,
    borderRadius: 4,
    boxShadow: `2px 2px 0 ${TileInk}`,
  },
  flat: { boxShadow: 'none' },
  /** A quarter of the picker's row (T-0668); its padding is half the gap. */
  optCell: { width: '25%' },
  optSquare: { width: '100%', aspectRatio: 1 },
  pressed: { transform: [{ translateY: 1 }] },
  optName: { fontFamily: Fonts.bold, fontSize: 11.5, lineHeight: 13, textAlign: 'center', color: TileInk },
  unkBig: { fontFamily: Fonts.monoMedium, fontSize: 26, lineHeight: 34, fontWeight: '700' },
  unkSmall: { fontFamily: Fonts.monoMedium, fontSize: 16, lineHeight: 20, fontWeight: '700' },
  madeBadge: { position: 'absolute', top: -6, right: -6, minWidth: 19, height: 15, paddingHorizontal: 4, borderRadius: 8, alignItems: 'center', justifyContent: 'center', opacity: 0.8 },
  madeText: { fontFamily: Fonts.monoMedium, fontSize: 9.5, lineHeight: 15, fontWeight: '700' },
  optIng: {
    minWidth: 76,
    maxWidth: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    padding: 8,
    borderWidth: 2,
    borderRadius: 4,
    boxShadow: `2px 2px 0 ${TileInk}`,
  },
  ingPart: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  op: { fontFamily: Fonts.monoMedium, fontSize: 13, fontWeight: '700' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingVertical: 3, paddingHorizontal: 6, borderWidth: 1.5, borderColor: TileInk, borderRadius: 3, minHeight: 28 },
  chipName: { fontFamily: Fonts.bold, fontSize: 11.5, color: TileInk },
  choice: { alignItems: 'center', gap: 4, padding: 6, borderWidth: 1, borderRadius: 6, width: 92 },
});
