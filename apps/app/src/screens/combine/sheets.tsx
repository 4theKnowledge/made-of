import { BottomSheet, RNHostView } from '@expo/ui';
import { useContext, createContext, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, TextInput, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Svg, { Circle, Path } from 'react-native-svg';

import { Glow } from '@/components/glow';
import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk, type Palette } from '@/constants/theme';
import { useSetting, useSettings } from '@/lib/settings';

import { optionKeys, pickerId } from './choice-keys';
import type { CatalogItem, CombineTheme, CombineView, Mission, TutorialStep } from './api';
import { groupHistoryByLevel, MISSION_EXAMPLES_LEAD, MISSION_EXAMPLES_SHOWN, missionNote } from './core';
import { cap, formatDuration, MISSIONS_PER_LEVEL, missionLabel, missionReward, pullBlocked, START_LIVES, turnsLeft, URGENT_TURNS, WIPE_UNLOCK_CHAPTER } from './format';
import { Lives } from './hud';
import { ManifestGrid, ManifestTile, ManifestTiles, NextDailyCountdown } from './manifest';
import { openSoundSheet } from './sound';
import { Spot } from './spot';
import { TileFace } from './tile';
import type { HelperMode, Result } from './use-combine-run';

/** Wait for the More sheet to go before the sound sheet comes up (two native sheets can't overlap). */
const SOUND_SHEET_GAP_MS = 420;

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
  more: (s) => s.signal === 'book-open' || s.spot === 'book',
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
          <View style={[styles.sheet, dense && styles.sheetDense, styles.fill]} accessibilityLabel={label} accessibilityViewIsModal onAccessibilityEscape={onClose}>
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

/** The web's HelpersButton icons (24-unit strokes). */
const HELPER_ICON: Record<HelperKey, string> = {
  hint: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z',
  move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
  swap: 'M7 7h11l-3-3M17 17H6l3 3',
  clear: 'M14 6l4 4M12 8l6-6 4 4-6 6M13 11 4 20',
  shore: 'M4 20h16M6 20V11l6-6 6 6v9M9 20v-6h6v6',
  pluck: 'M12 3v10M9 10l3 3 3-3M5 15v5h14v-5',
  pull: 'M4 4h16v6H4zM8 10v4h8v-4M12 14v6M9 17l3 3 3-3',
  wipe: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  undo: 'M9 14l-5-5 5-5M4 9h10a6 6 0 0 1 0 12h-4',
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
  const holdFull = !view.hold.some((h) => h == null);
  const boardEmpty = !view.board.some((b) => b != null);
  const wipe = view.chapter >= WIPE_UNLOCK_CHAPTER;
  const anyHelper = view.swaps + view.clears + view.hints + view.mv + view.shore + view.pluck + view.pulls > 0;
  const pullable = view.history.some((id) => pullBlocked(view, items, id) == null);
  // label: the web's aria label where it names why a helper is off (T-0596).
  const rows: { k: HelperKey; name: string; what: string; count: number | null; off: boolean; label?: string }[] = [
    { k: 'hint', name: 'Hint', what: 'Point out a combo, new ones first. If nothing fits, it teaches a recipe.', count: view.hints, off: view.hints === 0 },
    { k: 'move', name: 'Move', what: 'Pick up a tile on the board and put it somewhere else. Not a turn.', count: view.mv, off: view.mv === 0 },
    { k: 'swap', name: 'Swap', what: 'Trade your three tiles for three new ones', count: view.swaps, off: view.swaps === 0 },
    { k: 'clear', name: 'Clear', what: 'Remove one tile from the board', count: view.clears, off: view.clears === 0 },
    { k: 'shore', name: 'Shore', what: 'Anchor a crumbling tile — it won’t crumble again.', count: view.shore, off: view.shore === 0 },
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
      what: 'Bring anything you’ve had this run into your hold. Uses a turn. Making new things earns more.',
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
  return (
    <Sheet open={open} onClose={onClose} colors={colors} label="Helpers" coach={COACH.helpers}>
      <Text variant="kicker">Helpers</Text>
      {rows.map((r) => ({ ...r, off: r.off || (only != null && r.k !== only) })).map((r) => (
        <Pressable
          key={r.k}
          disabled={r.off}
          onPress={() => {
            onClose();
            onHelper(r.k);
          }}
          accessibilityRole="button"
          accessibilityLabel={r.label ?? `${r.name}. ${r.what}${r.count != null ? ` ${r.count} left.` : ''}`}
          accessibilityState={{ disabled: r.off }}
          style={({ pressed }) => [
            styles.helperRow,
            { borderColor: pressed ? colors.ink : colors.line, opacity: r.off ? 0.4 : 1, backgroundColor: colors.soft },
            only === r.k && { borderColor: colors.accent },
          ]}>
          {only === r.k ? <Glow color={colors.accent} radius={8} /> : null}
          <View style={[styles.helperIcon, { backgroundColor: colors.bg }]}>
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke={colors.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <Path d={HELPER_ICON[r.k]} />
            </Svg>
          </View>
          <View style={styles.helperText}>
            <Text style={{ fontFamily: Fonts.bold, fontSize: 15, lineHeight: 18, color: colors.ink }}>{r.name}</Text>
            <Text variant="muted" style={styles.helperWhat}>
              {r.what}
            </Text>
          </View>
          {r.count != null ? <Text style={[styles.count, { color: colors.ink }]}>{r.count}</Text> : null}
        </Pressable>
      ))}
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
      {/* No Fast section: the mode is retired (T-0582). */}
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
}: {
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
          <Text style={{ fontFamily: Fonts.bold, fontSize: 16, color: colors.ink }}>End this run?</Text>
          <Text variant="muted">Your score is banked as it stands.</Text>
          <View style={styles.equalButtons}>
            <CbButton label="Keep playing" onPress={close} colors={colors} style={styles.flex1} />
            <CbButton
              label="End run"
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
          <View style={styles.toggles}>{toggle('Haptics', haptics, setHaptics)}</View>
          <View style={[styles.menuSep, { backgroundColor: colors.line }]} />
          <Spot on={spotBook} colors={colors} radius={6}>
            {row({ label: 'Collection', a11y: 'Open collection', testID: 'combine-more-book', onPress: onBook, icon: ic('M4 5c3-1 6-1 8 1v14c-2-2-5-2-8-1zM20 5c-3-1-6-1-8 1v14c2-2 5-2 8-1z') })}
          </Spot>
          {/* Outside the spotlight, so it keeps the sheet's 10pt gap (T-0601). */}
          {row({ label: 'Your scores', onPress: onScores, icon: ic('M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3') })}
          {inTutorial ? null : row({
            label: 'End run',
            a11y: 'End run and bank score',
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
    <Sheet open={open} onClose={onClose} colors={colors} label="Journey" dense>
      {view.missions ? (
        <MissionJourney key={open ? 'open' : 'closed'} view={view} items={items} examples={examples} facts={facts} colors={colors} onItem={onItem} />
      ) : view.manifest ? (
        <>
          <Text variant="heading">Today’s list</Text>
          <ManifestGrid ids={view.manifest} found={view.manifestFound} items={items} colors={colors} onItem={onItem} />
          {view.bonus && view.bonus.length > 0 ? (
            <>
              <Text variant="muted">Bonus · optional, harder, just for the stars</Text>
              <ManifestGrid ids={view.bonus} found={view.bonusFound} items={items} colors={colors} onItem={onItem} bonus />
            </>
          ) : null}
        </>
      ) : (
        <Text variant="heading">Chapter {view.chapter + 1}</Text>
      )}
      <CbButton label="Collection" onPress={onBook} colors={colors} testID="combine-open-book" />
    </Sheet>
  );
}

/** The web's MissionJourney (JourneySheet.tsx, T-0610), at the web's
 *  measured sizes (.cbagesheet, .cbjmission, .cbjitem, .cbjchip, .cbjnav):
 *  "This run", the level and lives, how many missions to the next level, a
 *  card per open mission, then the run's mission log and discoveries as
 *  pages inside the sheet ("‹ This run" goes back). */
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
        <Pressable onPress={() => setPage('main')} accessibilityRole="button" accessibilityLabel="Back to this run" hitSlop={10} style={styles.jBack}>
          <Text style={[styles.jBackText, { color: colors.accent }]}>‹ This run</Text>
        </Pressable>
        {page === 'missions' ? (
          <>
            <Text style={[styles.jH3, ink]}>Missions this run</Text>
            <Text style={[styles.jP, muted]}>
              {view.missionsDone} done{missed > 0 ? `, ${missed} missed` : ''}. Newest first.
            </Text>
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
            <Text style={[styles.jH3, ink]}>Discoveries this run</Text>
            <Text style={[styles.jP, muted]}>
              {view.found.length} {view.found.length === 1 ? 'thing' : 'things'} made for the first time this run. Tap one for details.
            </Text>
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
        <Text style={[styles.jH3, styles.shrink, ink]}>
          <Text style={styles.jKicker}>This run · </Text>Level {level}
        </Text>
        {view.lives != null ? (
          <View style={styles.jLives} accessibilityLabel={`${view.lives} of ${START_LIVES} lives`}>
            <Lives lives={view.lives} colors={colors} size={9} />
            <Text style={[styles.jLivesText, muted]}>
              {view.lives} {view.lives === 1 ? 'life' : 'lives'}
            </Text>
          </View>
        ) : null}
      </View>
      <Text style={[styles.jP, muted]}>
        {toNext} more mission{toNext === 1 ? '' : 's'} to Level {level + 1}.
        {view.lives != null ? ' Run out of turns on one and you lose a life.' : ''}
      </Text>
      <View style={styles.jList}>
        {(view.missions ?? []).map((m) => (
          <MissionCard key={m.id} m={m} view={view} items={items} examples={examples?.[String(m.id)]} fact={m.target ? facts?.[m.target] : undefined} colors={colors} onItem={onItem} />
        ))}
        <NavRow label="Missions this run" meta={`${view.missionsDone} done${missed > 0 ? ` · ${missed} missed` : ''} ›`} disabled={log.length === 0} colors={colors} onPress={() => setPage('missions')} />
        <NavRow label="Discoveries this run" meta={`${view.found.length} ›`} disabled={view.found.length === 0} colors={colors} onPress={() => setPage('finds')} />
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
          {cap(target.kind)}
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

/** The web's HistorySheet (T-0394): everything the run has had, A–Z,
 *  newest first or (endless, T-0580) by the level each was first had at,
 *  with the web's search over 16 items. Browsing is just looking: an item
 *  opens its detail card. Opened from the Pull helper (`pick`, T-0596), a
 *  tap pulls that item into the hold instead; ones that can't come back
 *  are locked. */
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
  const [query, setQuery] = useState('');
  // T-0580: the Level sort is endless only (fast has no history; the daily has no levels).
  const levels = view.mode === 'endless';
  const by = sort === 'level' && !levels ? 'az' : sort;
  const made = new Set(view.found);
  const q = query.trim().toLowerCase();
  const list = view.history.flatMap((id) => {
    const it = items.get(id);
    return it && (!q || it.name.toLowerCase().includes(q)) ? [{ ...it, id }] : [];
  });
  if (by === 'newest') list.reverse();
  else list.sort((a, b) => a.name.localeCompare(b.name));
  const groups: { label: string | null; items: typeof list }[] =
    by === 'level' ? groupHistoryByLevel(list, view.historyLevel) : [{ label: null, items: list }];
  const searchable = view.history.length > 16;
  const segs: readonly (readonly ['az' | 'newest' | 'level', string])[] = [
    ['az', 'A–Z'],
    ['newest', 'Newest'],
    ...(levels ? ([['level', 'Level']] as const) : []),
  ];
  const tiles = (
    <>
      {groups.map((g) => (
        <View key={g.label ?? 'all'}>
          {g.label ? (
            <Text variant="mono" accessibilityRole="header" style={[styles.histLabel, { color: colors.muted }]}>
              {g.label}
            </Text>
          ) : null}
          <ManifestTiles label={g.label ? `History items, ${g.label}` : 'History items'}>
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
                        : `${name}${wasMade ? `, made this run${n > 1 ? ` ×${n}` : ''}` : ''}. Show details`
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
      {list.length === 0 ? <Text variant="muted">Nothing matches.</Text> : null}
    </>
  );
  return (
    <Sheet open={open} onClose={onClose} colors={colors} label="History" coach={COACH.history} snapPoints={searchable ? [{ fraction: 0.72 }, 'full'] : undefined}>
      <Text variant="mono" style={{ fontSize: 10.5, letterSpacing: 1, textTransform: 'uppercase', color: colors.accent }}>
        {pick ? 'Pull' : 'History'}
      </Text>
      <Text variant="heading">{pick ? 'Pick something to pull into your hold' : 'Everything you’ve had this run'}</Text>
      <Text style={{ fontSize: 14, lineHeight: 19, color: colors.ink }}>
        {pick
          ? `Uses a pull and a turn. ${view.pulls} pull${view.pulls === 1 ? '' : 's'} left; making new things earns more.`
          : 'Tap an item to see how it’s made.'}
      </Text>
      <View style={styles.histTools}>
        {searchable ? (
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={`Search ${view.history.length} items…`}
            placeholderTextColor={colors.muted}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            clearButtonMode="while-editing"
            accessibilityLabel="Search your history"
            style={[styles.histSearch, { borderColor: colors.ink, color: colors.ink, backgroundColor: colors.surface }]}
          />
        ) : null}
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
      </View>
      {/* The short list rides the sheet's own scroll (T-0626): a second,
          fixed-height scroller under the coach card and the heading ran
          past the bottom of the screen. The long one, in a sheet with snap
          points, scrolls in the space left. */}
      {searchable ? (
        <ScrollView style={styles.fill} contentContainerStyle={styles.histEnd} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {tiles}
        </ScrollView>
      ) : (
        tiles
      )}
    </Sheet>
  );
}

/** The engine is waiting for a choice: shown over the board, not dismissable unless cancellable. */
/** A tile's pictogram alone, small (the web's `.ic` in a chip or option). */
function Picto({ item, size }: { item: CatalogItem; size: number }) {
  return <TileFace item={item} size={size} label={false} style={styles.bare} />;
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
  const c = view.choosing;
  // The cards keep the order they opened in (T-0664): the server's answer
  // can reorder the hidden options the phone guessed, and cards jumping
  // under a finger pick the wrong one. Later lists are laid out in the first
  // order; each card still passes its live index.
  const [first, setFirst] = useState<{ id: string; keys: string[] } | null>(null);
  const keys = c ? optionKeys(c.options) : [];
  const id = c ? pickerId(c) : '';
  // A new picker: remember its order (set during render, React's pattern
  // for state that follows a prop).
  if (c && first?.id !== id) setFirst({ id, keys });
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
  const long = c != null && rows * ((c.kind === 'ingredients' ? 52 : cardW) + GAP) + 120 > fitMax;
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
      <View key={key} style={[styles.chip, { backgroundColor: TierFill[it.tier] }]}>
        <Picto item={it} size={20} />
        <Text style={styles.chipName}>{cap(it.name)}</Text>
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
          <Text style={[styles.chooseK, { color: colors.ink }]}>
            {c.kind === 'ingredients' ? 'These tiles could combine more than one way. Pick which recipe.' : 'These make more than one thing. Pick one.'}
          </Text>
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
                  accessibilityLabel={out ? `${cap(out.name)}${made > 0 ? `, made ${made} time${made === 1 ? '' : 's'} this run` : ''}` : 'Unknown item'}
                  style={({ pressed }) => [
                    styles.opt,
                    styles.optSquare,
                    out ? { backgroundColor: TierFill[out.tier] } : [unk, styles.flat],
                    made > 0 && { opacity: 0.72 },
                    pressed && styles.pressed,
                  ]}>
                  {out ? (
                    <>
                      <Picto item={out} size={Math.min(44, Math.round(cardW * 0.46))} />
                      <Text style={styles.optName} numberOfLines={2}>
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
}: {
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
  const shownFound = known.slice(-5).reverse();
  const hiddenFound = known.length - shownFound.length;
  const rank = result.rank;
  const progression = levels ? `Level ${s.chapter + 1} with ${s.missionsDone} mission${s.missionsDone === 1 ? '' : 's'} done` : `Chapter ${s.chapter + 1}`;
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
        <ScrollView contentInsetAdjustmentBehavior="never" contentContainerStyle={[styles.sheet, styles.resSheet]} accessibilityLabel="Run over" testID="combine-result">
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="View board" hitSlop={12} style={styles.resX}>
            <Text style={{ fontSize: 22, lineHeight: 24, color: colors.ink }}>×</Text>
          </Pressable>
          <Text style={[styles.resK, { color: colors.ink }]}>
            {daily ? `${won ? 'Daily complete' : 'Daily stopped'} · ${s.daily}` : s.daily ? `Daily game · ${s.daily}` : s.lives === 0 ? 'Out of lives' : s.board.every((b) => b != null) ? 'Board full' : s.score > 0 ? 'Run banked' : 'Run ended'}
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
                ? 'A new best!'
                : result.best > s.score
                  ? `${(result.best - s.score).toLocaleString('en')} from best (${result.best.toLocaleString('en')}).`
                  : `You reached ${progression}.`}
          </Text>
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
              : [
                  [String(made), 'things made'],
                  [String(levels ? s.missionsDone : s.chapter + 1), levels ? 'missions done' : 'chapter reached'],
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
              <Text style={[styles.resSub, { color: colors.muted, marginTop: 4 }]}>Most made</Text>
              <View style={styles.topRow}>
                {top.map(([id, n]) => (
                  <View key={id} accessibilityLabel={`${cap(items.get(id)!.name)} · made ${n}`}>
                    <TileFace item={items.get(id)!} size={30} label={false} />
                    <View style={[styles.slotN, { boxShadow: `0 0 0 1.5px ${colors.bg}` }]}>
                      <Text style={styles.slotNText}>{n}</Text>
                    </View>
                  </View>
                ))}
              </View>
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
              <Text style={[styles.resSub, { color: colors.muted, marginTop: 4 }]}>New discoveries</Text>
              <View style={styles.foundRow}>
                {shownFound.map((id) => {
                  const it = items.get(id)!;
                  return (
                    <View key={id} style={[styles.foundChip, { borderColor: colors.ink, backgroundColor: colors.surface }]}>
                      <TileFace item={it} size={22} label={false} style={{ borderWidth: 1.5, boxShadow: 'none' }} />
                      <Text style={{ fontFamily: Fonts.bold, fontSize: 12.5, color: colors.ink }}>{cap(it.name)}</Text>
                    </View>
                  );
                })}
                {hiddenFound > 0 ? (
                  <View style={[styles.foundChip, styles.foundMore, { borderColor: colors.ink }]}>
                    <Text variant="mono" style={{ fontSize: 12, color: colors.muted }}>
                      +{hiddenFound}
                    </Text>
                  </View>
                ) : null}
              </View>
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
        </ScrollView>
      </RNHostView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sheet: { padding: 20, paddingBottom: 32, gap: 10 },
  fill: { flex: 1 },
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
  jKicker: { fontFamily: Fonts.body },
  jH3: { fontFamily: Fonts.bold, fontSize: 16, lineHeight: 24 },
  jP: { fontFamily: Fonts.body, fontSize: 13, lineHeight: 18.2 },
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
  resX: { position: 'absolute', top: 8, right: 8, width: 32, height: 32, alignItems: 'center', justifyContent: 'center', zIndex: 2 },
  rankRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, alignSelf: 'stretch', paddingVertical: 10, paddingHorizontal: 14, borderWidth: 1.5, borderRadius: 3 },
  rankPos: { fontFamily: Fonts.monoMedium, fontSize: 28, lineHeight: 30 },
  cb3: { flexDirection: 'row', gap: 8, alignSelf: 'stretch' },
  cb3Cell: { flex: 1, minWidth: 0, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 4, borderWidth: 1.5, borderRadius: 3 },
  cb3V: { fontFamily: Fonts.monoMedium, fontSize: 20, lineHeight: 26 },
  topRow: { flexDirection: 'row', gap: 10, justifyContent: 'center', paddingVertical: 4 },
  slotN: { position: 'absolute', right: -7, bottom: -7, minWidth: 17, height: 17, paddingHorizontal: 4, borderRadius: 9, backgroundColor: TileInk, alignItems: 'center', justifyContent: 'center' },
  slotNText: { fontFamily: Fonts.monoMedium, fontSize: 10.5, lineHeight: 13, color: '#fff' },
  foundRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 6, rowGap: 5 },
  foundMore: { borderStyle: 'dashed', paddingHorizontal: 6, minHeight: 29, justifyContent: 'center' },
  menuK: { fontFamily: Fonts.monoMedium, fontSize: 11, letterSpacing: 0.9, textTransform: 'uppercase', textAlign: 'center' },
  toggles: { flexDirection: 'row', gap: 8 },
  toggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderRadius: 6, paddingVertical: 8, paddingHorizontal: 12 },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1.5, borderRadius: 6, paddingVertical: 10, paddingHorizontal: 8 },
  menuIcon: { width: 32, height: 32, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  menuSep: { height: 1.5, marginVertical: 2 },
  resK: { fontFamily: Fonts.monoMedium, fontSize: 11, letterSpacing: 0.9, textTransform: 'uppercase', textAlign: 'center' },
  resBig: { fontFamily: Fonts.monoMedium, fontSize: 52, lineHeight: 54, textAlign: 'center' },
  resSub: { fontSize: 13.5, textAlign: 'center' },
  equalButtons: { flexDirection: 'row', gap: 8, alignSelf: 'stretch' },
  flex1: { flex: 1 },
  seg: { flexDirection: 'row', borderWidth: 1.5, borderRadius: 4, overflow: 'hidden' },
  segBtn: { paddingVertical: 5, paddingHorizontal: 10 },
  histLabel: { marginTop: 8, fontSize: 11, letterSpacing: 0.44, textTransform: 'uppercase' },
  histTools: { flexDirection: 'row', alignItems: 'stretch', justifyContent: 'flex-end', gap: 8 },
  histEnd: { paddingBottom: 8 },
  histSearch: { flex: 1, minWidth: 0, paddingVertical: 8, paddingHorizontal: 10, fontSize: 14, borderWidth: 1.5, borderRadius: 4 },
  helperRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingVertical: 8, paddingLeft: 6, paddingRight: 10, borderWidth: 1.5, borderRadius: 8, alignSelf: 'stretch' },
  helperIcon: { width: 32, height: 32, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  helperText: { flex: 1, minWidth: 0, flexShrink: 1, gap: 1 },
  helperWhat: { fontSize: 12, lineHeight: 15, flexShrink: 1 },
  bare: { borderWidth: 0, backgroundColor: 'transparent', boxShadow: 'none', paddingHorizontal: 0 },
  chooseK: { fontFamily: Fonts.monoMedium, fontSize: 10.5, lineHeight: 14, letterSpacing: 0.6, textTransform: 'uppercase', textAlign: 'center', fontWeight: '700' },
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
  foundChip: { flexDirection: 'row', alignItems: 'center', gap: 3, borderWidth: 1.5, borderRadius: 3, paddingVertical: 2, paddingLeft: 3, paddingRight: 7 },
});
