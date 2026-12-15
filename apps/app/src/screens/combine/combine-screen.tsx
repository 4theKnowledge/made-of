import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, RefreshControl as NativeRefreshControl, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView, RefreshControl, ScrollView } from 'react-native-gesture-handler';
import { useAnimatedRef, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import type Animated from 'react-native-reanimated';

import { FeedbackSheet, type FeedbackPrefill } from '@/components/feedback-sheet';
import { NowPlayingHeaderChip, TabBarProbe } from '@/components/now-playing-bar';
import { lastEndlessTheme } from '@/lib/last-endless';
import { SafeArea } from '@/components/safe-area';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { haptic } from '@/lib/haptics';
import { useSession } from '@/lib/session';
import { siteUrl } from '@/lib/site';
import { useFetch } from '@/lib/use-fetch';

import { clog, combineRunApi, type RunMode, type TileSource } from './api';
import { Board } from './board';
import { DailyIntroCard } from './daily-intro';
import { CollectionSheet, ItemDetailSheet, type TileAction } from './detail';
import { cellCentre, cellSize, type DragShared } from './drag';
import { AlertToast, ToastStack } from './toasts';
import { HeaderRight, ModeTitle } from './header';
import { FxPill, helperInstruction, Progress } from './hud';
import { HowToSheet } from './howto';
import { Spot } from './spot';
import { CoachCard, GestureHand, markTutorialSeen, TutorialNudgeSheet, useTutorialSeen } from './tutorial';
import { TileFace } from './tile';
import { ActionRow, HoldGhost, HoldTray, Tray, useDragGhost } from './rack';
import { RecipesSheet } from './recipes-sheet';
import { RewardSheet } from './reward-sheet';
import { ScoresSheet } from './scores-sheet';
import { openLookSheet } from './look';
import { LookHost } from './look-sheet';
import { SoundHost } from './sound-sheet';
import {
  CbButton,
  ChoiceSheet,
  HelpersSheet,
  HistorySheet,
  JourneySheet,
  ModeSheet,
  MoreSheet,
  ResultSheet,
  SheetCoach,
  SOUND_SHEET_GAP_MS,
} from './sheets';
import { useCombineRun, type CellActionKind, type CombineRun } from './use-combine-run';

/**
 * Combine on the phone (T-0547): a thin view over a server-run game (D14),
 * a page in the Play tab's stack, above the tab bar; the run lives on the
 * server, so leaving keeps it and opening again resumes it. The board
 * keeps the web's composition (D12): top bar, tip, level and missions,
 * the board, History, Recipes and Helpers, the hold, then the tray in
 * thumb reach (T-0596).
 * Touch only (D17, D18): drag or tap-to-select, never keys.
 *
 * Params: `mode` = daily | endless, `theme` = a Combine theme code (endless;
 * the daily's theme comes from the server), `tutorial=1` opens straight
 * into the guided tutorial (Play's "How to play Combine" row, T-0637).
 */
export function CombineScreen() {
  const params = useLocalSearchParams<{ mode?: string; theme?: string; tutorial?: string }>();
  // Anything but daily (an old `mode=fast` link included) opens endless.
  const mode: RunMode = params.mode === 'daily' ? 'daily' : 'endless';
  // No theme given: the endless theme last played here (T-0659).
  const theme = mode === 'daily' ? 'everything' : params.theme || lastEndlessTheme() || 'everything';
  const signedIn = !!useSession().user;
  /** The guided tutorial replaces the board until it's finished or exited. */
  const [tutorial, setTutorial] = useState(params.tutorial === '1');
  return (
    <>
      <Stack.Screen
        options={{
          title: mode === 'daily' ? 'Daily Combine' : 'Combine',
          headerTitleAlign: 'center',
          headerRight: () => <NowPlayingHeaderChip exclude="combine" compact />,
        }}
      />
      <GestureHandlerRootView style={{ flex: 1 }}>
        {/* A new mode or theme is a new game. */}
        <Game
          key={`${mode}:${theme}:${tutorial ? 'tutorial' : 'run'}`}
          mode={mode}
          theme={theme}
          tutorial={tutorial}
          onTutorial={() => setTutorial(true)}
          onTutorialEnd={() => {
            // Finishing or exiting both count as seen, as on the web.
            markTutorialSeen(signedIn);
            setTutorial(false);
          }}
        />
      </GestureHandlerRootView>
    </>
  );
}

type SheetName = 'scores' | 'nudge' | 'choose' | 'reward' | 'recipes' | 'helpers' | 'mode' | 'more' | 'journey' | 'history' | 'howto' | 'result' | 'detail' | 'book';

/** Native sheets present one at a time: asking for the next while the last
 *  is still sliding away is silently ignored on iOS. That's how "End run"
 *  once left no result on screen (T-0557): the result sheet was asked for
 *  while the More sheet was dismissing, and the Results button then set the
 *  same `open` state again, which re-presented nothing. So every sheet goes
 *  through here: close the current one, wait for it to go, then present. */
const SHEET_GAP_MS = 420;

function useSheets() {
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const closedAt = useRef(0);
  const current = useRef<SheetName | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (pending.current && clearTimeout(pending.current)), []);
  const set = (s: SheetName | null) => {
    if (current.current && !s) closedAt.current = Date.now();
    current.current = s;
    setSheet(s);
  };
  const open = (s: SheetName) => {
    if (pending.current) clearTimeout(pending.current);
    pending.current = null;
    if (current.current === s) return;
    if (current.current) set(null);
    const wait = SHEET_GAP_MS - (Date.now() - closedAt.current);
    if (wait <= 0) return set(s);
    pending.current = setTimeout(() => {
      pending.current = null;
      set(s);
    }, wait);
  };
  /** A sheet's own dismiss (swipe or button): only closes if it's still the one up. */
  const close = (s: SheetName) => {
    if (current.current === s) set(null);
  };
  /** Nothing up and nothing on its way. */
  const idle = () => !current.current && !pending.current;
  return { sheet, open, close, idle, closeAll: () => set(null) };
}

/** Pull to refresh (T-0558) over a fixed-height screen: re-reads the
 *  server's view, never resets. A light tap as it starts, like the other
 *  screens. The scroll never scrolls the content (it's exactly the screen's
 *  height); it only bounces to pull. A tile's pan (minDistance 6, below the
 *  scroll's slop) claims the touch first, and while a tile is up the
 *  scroll is switched off, so a downward tile drag never refreshes. */
function PullFrame({ g, locked, children }: { g: CombineRun; locked: boolean; children: (height: number) => ReactNode }) {
  const c = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  const [height, setHeight] = useState(0);
  const onRefresh = () => {
    clog('pull to refresh');
    haptic('move');
    setRefreshing(true);
    Promise.resolve()
      .then(g.refresh)
      .catch(() => {})
      .finally(() => setRefreshing(false));
  };
  return (
    <ScrollView
      style={styles.fill}
      contentContainerStyle={{ minHeight: height }}
      contentInsetAdjustmentBehavior="never"
      alwaysBounceVertical
      scrollEnabled={!locked}
      showsVerticalScrollIndicator={false}
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
      refreshControl={
        <RefreshControl enabled={!locked} refreshing={refreshing} onRefresh={onRefresh} tintColor={c.muted} colors={[c.accent]} progressBackgroundColor={c.surface} />
      }>
      {height > 0 ? <View style={{ height }}>{children(height)}</View> : null}
    </ScrollView>
  );
}

function Game({
  mode,
  theme,
  tutorial,
  onTutorial,
  onTutorialEnd,
}: {
  mode: RunMode;
  theme: string;
  tutorial: boolean;
  onTutorial: () => void;
  onTutorialEnd: () => void;
}) {
  const c = useTheme();
  const reduceMotion = useReducedMotion();
  const g = useCombineRun({ mode, theme, reduceMotion, tutorial, onTutorialEnd });
  const tut = g.tutorial;
  const step = tut?.step ?? null;
  const spot = step?.spot ?? null;
  const themes = useFetch(() => combineRunApi.themes(), []);
  const hover = useSharedValue(-1);
  const boardRef = useAnimatedRef<Animated.View>();
  const holdRef = useAnimatedRef<Animated.View>();
  const [dragSource, setDragSource] = useState<{ source: TileSource; slot: number } | null>(null);
  /** A finger is on a draggable tile: the screen's scroll and pull-to-refresh stand down. */
  const [grabbing, setGrabbing] = useState(false);
  const [area, setArea] = useState({ x: 0, y: 0, w: 0, h: 0 });
  const [trayAt, setTrayAt] = useState({ x: 0, y: 0, w: 0 });
  /** The step whose demo hand the player has waved off by touching a tile. */
  const [handOff, setHandOff] = useState<string | null>(null);
  const sheets = useSheets();
  const [activeReady, setActiveReady] = useState<string | null>(null);
  /** History is open from the Pull helper: tap a tile to pull it (T-0596). */
  const [pickPull, setPickPull] = useState(false);
  const signedIn = !!useSession().user;
  const [seen, dismissNudge] = useTutorialSeen(signedIn);
  /** The daily intro's pull to refresh (T-0582). */
  const [introPulling, setIntroPulling] = useState(false);
  /** A load error's toast, waved away (the Try again button stays). */
  const [hiddenError, setHiddenError] = useState<string | null>(null);
  // A helper mode armed is a tutorial signal (Choose Move / Shore).
  const armed = g.helperMode;
  // The web's phone layout hides the tip line, so the board cues the mode
  // (the helper button turns Cancel, targets ring); screen readers hear it.
  const instruction = helperInstruction(armed, g.moveFrom);
  useEffect(() => {
    if (instruction) AccessibilityInfo.announceForAccessibility(instruction);
  }, [instruction]);
  useEffect(() => {
    if (armed === 'move') tut?.signal('move-mode');
    if (armed === 'shore') tut?.signal('shore-mode');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [armed]);
  // A new lesson starts with every sheet closed, as on the web.
  const lessonKey = step ? step.lesson : null;
  useEffect(() => {
    if (lessonKey != null) sheets.closeAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessonKey]);
  /** The feedback sheet, seeded (a report) or blank (Send feedback). */
  const [feedback, setFeedback] = useState<FeedbackPrefill | 'blank' | null>(null);
  const openFeedback = (f: FeedbackPrefill | 'blank') => {
    sheets.closeAll();
    // A page sheet over a closing bottom sheet: wait like useSheets does.
    setTimeout(() => setFeedback(f), SHEET_GAP_MS);
  };

  // The tutorial nudge, as a sheet (D21): a fresh or finished board, until
  // seen, never over a lifted tile or another sheet.
  const wantNudge =
    !tut && seen === false && !!g.view && !(g.view.mode === 'daily' && !g.startedAt && !g.view.over) && (g.view.moves === 0 || g.view.over) && dragSource == null && !g.selected;
  useEffect(() => {
    if (wantNudge && sheets.idle()) sheets.open('nudge');
    else if (!wantNudge && sheets.sheet === 'nudge') sheets.close('nudge');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantNudge, sheets.sheet]);

  // A picker opens as a sheet while the run waits on a choice (D21), in the
  // same frame as the move that opened it (T-0648).
  const choosingKey = g.view?.choosing ? `${g.view.moves}:${g.view.choosing.kind}:${g.view.choosing.options.length}` : null;
  useLayoutEffect(() => {
    if (choosingKey) sheets.open('choose');
    else sheets.close('choose');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choosingKey]);
  // A level-up reward waits to be picked (T-0720): its sheet, the same way.
  const rewardKey = g.view?.levelReward?.length && !g.view.over && !g.view.choosing ? `${g.view.chapter}` : null;
  useLayoutEffect(() => {
    if (rewardKey) sheets.open('reward');
    else sheets.close('reward');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rewardKey]);

  // The result goes up once the run is banked (after any sheet that was open).
  const resultKey = g.result ? `${g.result.final.score}:${g.result.final.moves}` : null;
  useEffect(() => {
    if (resultKey) sheets.open('result');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultKey]);

  const v = g.view;
  const drag: DragShared = { hover, boardRef, holdRef, n: v?.n ?? 6 };
  // A tile lifted out of the scrolling hold is drawn over the game (T-0655).
  const { ghost: holdGhost, layer: ghostLayer, tile: ghostTile } = useDragGhost();
  const active = dragSource ?? g.selected;
  const preview = active ? (g.aff.targets[`${active.source}:${active.slot}`] ?? null) : null;
  // The board tile a long-press opened the card from (T-0628); null when
  // it came from the collection or a recipe chip.
  const [detailCell, setDetailCell] = useState<number | null>(null);
  // The long-press card's actions for the tile it was opened from (T-0628),
  // only while that tile is still there and the run is live. Same checks as
  // the helpers; the tutorial keeps its scripted helper steps.
  const tileActions = ((): TileAction[] | undefined => {
    const cell = detailCell;
    if (cell == null || !v || v.over || tut || !g.detail || v.board[cell] !== g.detail.id) return undefined;
    const id = v.board[cell];
    const crumb = v.crumb[cell];
    const act = (kind: CellActionKind) => () => {
      sheets.close('detail');
      setDetailCell(null);
      g.closeItem();
      g.cellAction(kind, cell);
    };
    const out: TileAction[] = [];
    if (g.aff.promote.includes(cell)) out.push({ key: 'promote', label: 'Promote', count: null, onPress: act('promote') });
    if (v.shore > 0 && crumb && crumb.id === id && !v.shored[cell]) out.push({ key: 'shore', label: 'Shore', count: v.shore, onPress: act('shore') });
    if (v.pluck > 0 && v.hold.some((h) => h == null)) out.push({ key: 'pluck', label: 'Stash', count: v.pluck, onPress: act('pluck') });
    if (v.mv > 0) out.push({ key: 'move', label: 'Move', count: v.mv, onPress: act('move') });
    if (v.clears > 0) out.push({ key: 'clear', label: 'Clear', count: v.clears, onPress: act('clear') });
    return out;
  })();
  const pickMode = (m: RunMode, t: string) => {
    if (tut) tut.exit();
    router.setParams({ mode: m, theme: t });
  };
  const openItem = (id: string) => {
    g.openItem(id);
    sheets.open('detail');
  };
  const openBook = () => {
    g.openBook();
    sheets.open('book');
  };
  const coach = step && tut ? (
    <CoachCard step={step} nudge={tut.nudge} done={tut.done} colors={c} onNext={tut.next} onBack={tut.back} onJump={tut.jump} onExit={tut.exit} />
  ) : null;

  // Alerts are toasts over the screen (T-0582), never inline: an inline
  // banner pushed the board and tray down. A load error rides the same toast
  // with Try again.
  const loadError = g.phase === 'error' && g.error && g.error !== hiddenError ? g.error : null;
  const alert = g.banner ? (
    <AlertToast key={g.banner} text={g.banner} colors={c} onDismiss={g.dismissBanner} />
  ) : loadError ? (
    <AlertToast key={loadError} text={loadError} colors={c} onDismiss={() => setHiddenError(loadError)} action={{ label: 'Try again', onPress: g.retry }} />
  ) : null;

  // D20: the mode, the game switch and More live in the native header.
  const header = (
    <Stack.Screen
      options={{
        headerTitleAlign: 'center',
        headerTitle: () => (
          <ModeTitle
            view={v}
            mode={mode}
            theme={theme}
            themes={themes.data ?? []}
            themeName={g.themeName}
            colors={c}
            inTutorial={tut != null}
            best={g.best}
            spotScore={spot === 'score'}
            tutorialSeen={seen === true}
            onTutorial={onTutorial}
            onInfo={(to) => sheets.open(to)}
            onPick={pickMode}
            onSheet={() => sheets.open('mode')}
            onExitTutorial={() => tut?.exit()}
          />
        ),
        headerRight: () => (
          <HeaderRight
            colors={c}
            inTutorial={tut != null}
            spotMore={spot === 'more'}
            canEnd={!!v && !v.over && v.moves > 0}
            canRestart={mode !== 'daily'}
            restartScore={v && !v.over ? v.score : 0}
            canShare={mode === 'daily' && !!v?.over}
            onRestart={g.restartRun}
            onShare={() => void g.share()}
            onSheet={() => {
              sheets.open('more');
              tut?.signal('more-open');
            }}
            onBook={openBook}
            onScores={() => sheets.open('scores')}
            onHelp={() => sheets.open('howto')}
            onTutorial={onTutorial}
            onFeedback={() => openFeedback('blank')}
            onEnd={g.endRun}
          />
        ),
      }}
    />
  );

  // The daily's intro (T-0582), before Start and once today is done: the
  // Link start card's pattern, in place of the whole game (the list strip
  // and the board stay hidden until Start).
  const waitingStart = !!v && v.mode === 'daily' && !g.startedAt && !v.over;
  if (g.phase === 'played' || (g.phase !== 'loading' && g.phase !== 'error' && waitingStart)) {
    const p = g.played;
    const played =
      g.phase !== 'played'
        ? null
        : p && p.coreSize
          ? {
              turns: p.turns ?? 0,
              coreFound: p.coreFound ?? 0,
              coreSize: p.coreSize,
              bonusFound: p.bonusFound ?? 0,
              bonusSize: p.bonusSize ?? 0,
              score: p.score,
              made: p.made,
              durationMs: null,
            }
          : ('done' as const);
    const pullIntro = () => {
      haptic('move');
      setIntroPulling(true);
      Promise.resolve()
        .then(g.refresh)
        .catch(() => {})
        .finally(() => setIntroPulling(false));
    };
    return (
      <View style={[styles.fill, { backgroundColor: c.bg }]}>
        {header}
        <SafeArea>
          <View style={[styles.column, styles.fill]}>
            <DailyIntroCard
              day={g.day}
              coreSize={v?.manifest?.length ?? 0}
              record={g.dailyRecord}
              played={played}
              colors={c}
              refreshControl={
                <NativeRefreshControl refreshing={introPulling} onRefresh={pullIntro} tintColor={c.muted} colors={[c.accent]} progressBackgroundColor={c.surface} />
              }
              onStart={() => void g.startDaily()}
              onNotReady={() => router.back()}
              onHelp={() => sheets.open('howto')}
              onTutorial={onTutorial}
              manifest={v?.manifest ?? undefined}
              bonus={v?.bonus ?? undefined}
              items={g.items}
              onShare={() => void g.share()}
              onEndless={() => pickMode('endless', lastEndlessTheme() ?? 'everything')}
            />
            {alert}
          </View>
        </SafeArea>
        <HowToSheet open={sheets.sheet === 'howto'} onClose={() => sheets.close('howto')} mode="daily" missions={false} themeName={g.themeName} colors={c} />
        <TabBarProbe />
      </View>
    );
  }

  if (g.phase === 'loading' || g.phase === 'error' || !v) {
    return (
      <View style={[styles.fill, { backgroundColor: c.bg }]}>
        {header}
        <SafeArea>
          <View style={styles.fill}>
            <PullFrame g={g} locked={false}>
              {() => (
                <View style={[styles.fill, styles.center]}>
                  {g.phase === 'error' ? (
                    // The message is the toast above; the button stays if it's waved away.
                    <CbButton label="Try again" onPress={g.retry} colors={c} />
                  ) : (
                    <ActivityIndicator color={c.ink} />
                  )}
                </View>
              )}
            </PullFrame>
            {alert}
          </View>
        </SafeArea>
        <TabBarProbe />
      </View>
    );
  }

  const helpersLeft =
    v.swaps + v.clears + v.hints + v.mv + v.shore + v.pluck + v.pulls + (v.chapter >= 2 ? 1 : 0) + (v.canUndo ? 1 : 0);
  const ready = g.aff.ready ?? [];
  const lit = activeReady ? ready.find((r) => r.id === activeReady) ?? null : null;
  const hl = step?.hl ?? null;
  const stepKey = step ? `${step.lesson}:${step.step}` : null;
  const tutIds = hl && (hl.tray.length || hl.hold.length)
    ? new Set([...hl.tray.map((i) => v.tray[i]), ...hl.hold.map((i) => v.hold[i])].filter((x): x is string => !!x))
    : null;
  const hintIds =
    tutIds ??
    (lit
      ? new Set([...lit.tray.map((i) => v.tray[i]), ...lit.hold.map((i) => v.hold[i])].filter((x): x is string => !!x))
      : g.hint?.using
        ? new Set([g.hint.using])
        : null);
  const tutLock = !!hl && (hl.board.length > 0 || hl.tray.length > 0 || hl.hold.length > 0);
  const rack = {
    holdGhost,
    onGrab: setGrabbing,
    lock: tutLock,
    view: v,
    items: g.items,
    selected: g.selected,
    canDrag: g.canDrag(),
    drag,
    colors: c,
    reduceMotion,
    hintIds,
    onOk: g.aff.onOk,
    onSlotTap: (source: TileSource, slot: number) => {
      if (stepKey) setHandOff(stepKey);
      g.tapSlot(source, slot);
    },
    onPickup: (source: TileSource, slot: number) => {
      if (stepKey) setHandOff(stepKey);
      g.setSelected(null);
      g.setHelperMode(null);
      setDragSource({ source, slot });
    },
    onDrop: (source: TileSource, slot: number, cell: number) => {
      setDragSource(null);
      return g.dropTile(source, slot, cell);
    },
    onHoldDrop: (slot: number) => {
      setDragSource(null);
      g.toHold(slot);
    },
    onRelease: () => setDragSource(null),
    onInfo: openItem,
  };

  // The demo hand (the web's GestureHand): the outlined tray tile onto the
  // first outlined cell, or the middle of the board when any cell will do.
  const demoSlot = step?.demo && hl ? hl.tray[0] : undefined;
  const demoItem = demoSlot != null ? g.items.get(v.tray[demoSlot] ?? '') : undefined;
  const boardSize = Math.min(area.w, area.h);
  const traySize = Math.max(0, Math.min(92, Math.floor((area.w + 2 * Spacing.three - 2 * 14) / 3)));
  const hand =
    demoSlot != null && demoItem && handOff !== stepKey && !active && boardSize >= 160 && trayAt.w > 0 ? (
      <GestureHand
        key={stepKey}
        from={{ x: trayAt.x + trayAt.w / 2 + (demoSlot - 1) * (traySize + 14), y: trayAt.y + 4 + traySize / 2 }}
        to={cellCentre(hl?.board[0] ?? 14, area.x + (area.w - boardSize) / 2, area.y + (area.h - boardSize) / 2, boardSize, v.n)}
        tileSize={traySize}
        targetSize={cellSize(boardSize, v.n)}
        tile={<TileFace item={demoItem} size={traySize} label />}
        colors={c}
      />
    ) : null;

  return (
    <SheetCoach.Provider value={coach && step ? { node: coach, step } : null}>
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      {header}
      {/* A tab scene: the tray sits above the tab bar and home indicator, and the
          board takes whatever height is left. Hit-testing measures the board and
          hold views themselves, so the tab bar is never a drop target. */}
      <SafeArea>
        <View style={styles.fill}>
        <PullFrame g={g} locked={dragSource != null || grabbing || g.helperMode != null || g.selected != null}>
          {() => (
            <View style={[styles.column, styles.game]}>
              {coach}
              {/* The tutorial hides the strip, as the web does (T-0602): only
                  the missions lesson shows it, since it teaches the strip. */}
              {tut == null || v.missions ? (
                <Spot on={spot === 'chapter'} colors={c} radius={6}>
                  <Progress view={v} items={g.items} colors={c} onOpen={() => sheets.open('journey')} onItem={openItem} redrawing={g.helperMode === 'redraw'} onRedraw={g.redraw} />
                </Spot>
              ) : null}
              <View style={styles.boardArea} onLayout={(e) => setArea({ x: e.nativeEvent.layout.x, y: e.nativeEvent.layout.y, w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
                {spot === 'board' ? <Spot on colors={c} radius={6} style={styles.cover}>{null}</Spot> : null}
                {g.fx.chain > 1 ? <FxPill text={`×${g.fx.chain} chain`} colors={c} /> : null}
                {Math.min(area.w, area.h) >= BOARD_MIN ? (
                  <Board
                    view={v}
                    items={g.items}
                    fx={g.fx}
                    preview={preview}
                    pendingCell={g.pendingCell}
                    promote={g.aff.promote}
                    helperMode={g.helperMode}
                    moveFrom={g.moveFrom}
                    hintCells={hl?.board.length ? null : lit ? lit.board : (g.hint?.cells ?? null)}
                    tutCells={hl?.board.length ? hl.board : null}
                    promoteN={g.aff.promoteN}
                    drag={drag}
                    boardRef={boardRef}
                    size={Math.min(area.w, area.h)}
                    colors={c}
                    reduceMotion={reduceMotion}
                    onCellTap={g.tapCell}
                    onMoveDrop={g.moveDrop}
                    onOk={g.aff.onOk}
                    onGrab={setGrabbing}
                    onCellInfo={(cell) => {
                      const id = v.board[cell];
                      if (id) {
                        setDetailCell(cell);
                        openItem(id);
                      }
                    }}
                  />
                ) : null}
              </View>
              {v.over ? (
                <View style={styles.overRow}>
                  <CbButton
                    label={g.finishing ? 'Banking…' : g.result ? 'Results' : 'Bank score'}
                    primary
                    disabled={g.finishing}
                    onPress={() => (g.result ? sheets.open('result') : g.bank())}
                    colors={c}
                    testID="combine-results"
                  />
                  <CbButton label={mode === 'daily' ? 'Play endless' : 'Play again'} onPress={mode === 'daily' ? () => pickMode('endless', lastEndlessTheme() ?? 'everything') : g.playAgain} colors={c} />
                </View>
              ) : (
                <>
                  <ActionRow
                    view={v}
                    colors={c}
                    spot={spot}
                    helpersLeft={helpersLeft}
                    modeActive={g.helperMode != null}
                    onHistory={() => {
                      setPickPull(false);
                      sheets.open('history');
                      tut?.signal('history-open');
                    }}
                    onHelpers={() => {
                      if (g.helperMode) g.setHelperMode(null);
                      else {
                        sheets.open('helpers');
                        tut?.signal('helpers-open');
                      }
                    }}
                    onRecipes={() => {
                      setActiveReady(null);
                      sheets.open('recipes');
                    }}
                    ready={ready}
                  />
                  <HoldTray
                    {...rack}
                    spot={spot}
                    holdRef={holdRef}
                    onHoldTap={() => {
                      // A tray tile is up: tapping the hold keeps it (the tap path to the drop).
                      if (g.selected?.source === 'tray') g.toHold(g.selected.slot);
                    }}
                  />
                  <View onLayout={(e) => setTrayAt({ x: e.nativeEvent.layout.x, y: e.nativeEvent.layout.y, w: e.nativeEvent.layout.width })}>
                    <Spot on={spot === 'tray'} colors={c} radius={8}>
                      <Tray {...rack} width={area.w + 2 * Spacing.three} />
                    </Spot>
                  </View>
                </>
              )}
              {hand}
              <HoldGhost ghost={holdGhost} layer={ghostLayer} tile={ghostTile} colors={c} />
            </View>
          )}
        </PullFrame>
        {alert}
        </View>
      </SafeArea>
      <TabBarProbe />
      <FeedbackSheet
        open={feedback != null}
        initial={feedback && feedback !== 'blank' ? feedback : undefined}
        onDismiss={() => setFeedback(null)}
        url={siteUrl('/combine')}
      />
      {g.fx.close ? <FxPill text={`Close call! +${g.fx.close}`} colors={c} centre /> : null}
      <ToastStack
        toasts={g.toasts}
        hint={g.hint}
        items={g.items}
        colors={c}
        onDismiss={(k) => {
          g.dismissToast(k);
          if (k === 'discovery') tut?.signal('discovery-closed');
        }}
        spotDiscovery={spot === 'discovery'}
        onDismissHint={g.dismissHint}
        react={tut ? undefined : {
          signedIn,
          onReport: (payload) => openFeedback({ type: 'report', payload }),
          onSignIn: () => router.push('/account'),
        }}
      />

      <TutorialNudgeSheet
        open={sheets.sheet === 'nudge'}
        colors={c}
        onTry={() => {
          sheets.close('nudge');
          onTutorial();
        }}
        onDismiss={() => {
          sheets.close('nudge');
          markTutorialSeen(signedIn);
          dismissNudge();
        }}
      />
      <RewardSheet
        open={sheets.sheet === 'reward'}
        onClose={() => {
          sheets.close('reward');
          // It must be answered: closing brings it back.
          if (v.levelReward?.length && !v.over) sheets.open('reward');
        }}
        view={v}
        colors={c}
        onPick={(i) => {
          sheets.close('reward');
          g.pickReward(i);
        }}
      />
      <ChoiceSheet
        open={sheets.sheet === 'choose'}
        onClose={() => {
          sheets.close('choose');
          // The web's promote picker cancels; the others must be answered, so it comes back.
          if (v.choosing?.cancellable) g.cancelChoice();
          else if (v.choosing) sheets.open('choose');
        }}
        view={v}
        items={g.items}
        colors={c}
        onChoose={(i) => {
          sheets.close('choose');
          g.choose(i);
        }}
        onCancel={() => {
          sheets.close('choose');
          g.cancelChoice();
        }}
      />
      <RecipesSheet
        open={sheets.sheet === 'recipes'}
        onClose={() => sheets.close('recipes')}
        view={v}
        items={g.items}
        colors={c}
        ready={ready}
        onPick={(id) => {
          sheets.close('recipes');
          setActiveReady(id);
          tut?.signal('recipe-chip');
        }}
      />
      <HelpersSheet
        open={sheets.sheet === 'helpers'}
        onClose={() => sheets.close('helpers')}
        view={v}
        items={g.items}
        colors={c}
        onHelper={(k) => {
          // Pull opens History to pick from (T-0596); the rest arm or fire.
          if (k !== 'pull') return g.helper(k);
          g.setHelperMode(null);
          g.setSelected(null);
          setPickPull(true);
          sheets.open('history');
          tut?.signal('pull-open');
        }}
        only={step?.menu ?? null}
      />
      <ModeSheet
        open={sheets.sheet === 'mode'}
        onClose={() => sheets.close('mode')}
        themes={themes.data ?? []}
        current={{ mode, theme }}
        colors={c}
        onPick={pickMode}
      />
      <ScoresSheet
        open={sheets.sheet === 'scores'}
        onClose={() => sheets.close('scores')}
        colors={c}
        signedIn={signedIn}
        theme={theme}
        themeName={g.themeName}
        season={g.season}
        current={v && !v.over ? v.score : 0}
        scoreBy={v?.scoreBy}
        missions={!!v?.missions}
      />
      <LookHost colors={c} onClosed={() => tut?.signal('look-closed')} />
      <SoundHost colors={c} challenge={!!v?.missions?.some((m) => m.challenge) && !v.over} />
      <MoreSheet
        open={sheets.sheet === 'more'}
        onClose={() => sheets.close('more')}
        canEnd={!v.over && v.moves > 0}
        inTutorial={tut != null}
        spotBook={spot === 'book'}
        spotLook={spot === 'look'}
        onLook={() => {
          openLookSheet(SOUND_SHEET_GAP_MS);
          tut?.signal('look-open');
        }}
        colors={c}
        onEnd={g.endRun}
        onBook={openBook}
        onScores={() => sheets.open('scores')}
        onHelp={() => sheets.open('howto')}
        onTutorial={() => {
          sheets.closeAll();
          onTutorial();
        }}
        onFeedback={() => openFeedback('blank')}
      />
      <HowToSheet
        open={sheets.sheet === 'howto'}
        onClose={() => sheets.close('howto')}
        mode={v.mode === 'tutorial' ? 'endless' : v.mode}
        missions={v.missions != null}
        themeName={g.themeName}
        colors={c}
      />
      <HistorySheet
        open={sheets.sheet === 'history'}
        onClose={() => {
          sheets.close('history');
          setPickPull(false);
        }}
        view={v}
        items={g.items}
        colors={c}
        pick={pickPull}
        only={step && step.hl.history.length ? step.hl.history : null}
        onItem={(id) => {
          if (pickPull) {
            sheets.close('history');
            setPickPull(false);
            g.pull(id);
          } else openItem(id);
        }}
      />
      <JourneySheet
        open={sheets.sheet === 'journey'}
        onClose={() => sheets.close('journey')}
        view={v}
        items={g.items}
        examples={g.aff.missionExamples}
        facts={g.aff.missionFacts}
        colors={c}
        onItem={openItem}
        onBook={openBook}
      />
      <ItemDetailSheet
        open={sheets.sheet === 'detail'}
        onClose={() => {
          sheets.close('detail');
          setDetailCell(null);
          g.closeItem();
        }}
        actions={tileActions}
        detail={g.detail}
        loadEvidence={g.loadEvidence}
        items={g.items}
        colors={c}
        signedIn={signedIn}
        onReport={(payload) => {
          g.closeItem();
          openFeedback({ type: 'report', payload });
        }}
        onSignIn={() => {
          sheets.closeAll();
          router.push('/account');
        }}
        onItem={openItem}
        onExplore={(code) => {
          sheets.closeAll();
          router.push({ pathname: '/item/[code]', params: { code } });
        }}
        onRetry={() => g.detail && g.openItem(g.detail.id)}
      />
      <CollectionSheet
        open={sheets.sheet === 'book'}
        onClose={() => sheets.close('book')}
        book={g.book}
        colors={c}
        onItem={openItem}
        onRetry={g.openBook}
      />
      <ResultSheet
        open={sheets.sheet === 'result' && !!g.result}
        onClose={() => sheets.close('result')}
        result={g.result}
        items={g.items}
        themeName={g.themeName}
        signedIn={g.handle != null}
        colors={c}
        onShare={() => void g.share()}
        onPlayAgain={() => {
          sheets.closeAll();
          if (mode === 'daily') pickMode('endless', lastEndlessTheme() ?? 'everything');
          else g.playAgain();
        }}
        headStarts={mode === 'endless' ? g.headStarts : []}
        onPlayFrom={(l) => {
          sheets.closeAll();
          g.playFrom(l);
        }}
      />
    </View>
    </SheetCoach.Provider>
  );
}

/** The smallest board drawn (pt): below it a 6×6 cell is under ~20pt. */
const BOARD_MIN = 120;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', padding: Spacing.four },
  column: { width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  game: { flex: 1, paddingHorizontal: Spacing.three, paddingTop: Spacing.two, paddingBottom: Spacing.two, gap: Spacing.two },
  // Edge to edge (D20): the board takes the screen's full width.
  // It takes the height that's left and the board sizes to it. No minHeight:
  // a floor here made anything taller above (an inline banner, the coach)
  // push the hold row and tray past the frame's fixed height, over the board
  // and the tab bar (T-0582). It clips rather than overflows.
  boardArea: { flex: 1, minHeight: 0, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', marginHorizontal: -Spacing.three },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'center' },
  cover: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  overRow: { flexDirection: 'row', gap: 8, justifyContent: 'center', paddingVertical: 8 },
});
