import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView, RefreshControl, ScrollView } from 'react-native-gesture-handler';
import { useAnimatedRef, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import type Animated from 'react-native-reanimated';

import { FeedbackSheet, type FeedbackPrefill } from '@/components/feedback-sheet';
import { NowPlayingHeaderChip, TabBarProbe } from '@/components/now-playing-bar';
import { SafeArea } from '@/components/safe-area';
import { Text } from '@/components/text';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { haptic } from '@/lib/haptics';
import { useSession } from '@/lib/session';
import { siteUrl } from '@/lib/site';
import { useFetch } from '@/lib/use-fetch';

import { clog, combineRunApi, type RunMode, type TileSource } from './api';
import { Board } from './board';
import { CollectionSheet, ItemDetailSheet } from './detail';
import type { DragShared } from './drag';
import { ToastStack } from './toasts';
import { HistoryRow, Progress, TipLine, TopBar } from './hud';
import { HowToSheet } from './howto';
import { HoldRow, Tray } from './rack';
import {
  CbButton,
  ChoicePanel,
  DailyStartPanel,
  HelpersSheet,
  HistorySheet,
  JourneySheet,
  ModeSheet,
  MoreSheet,
  PlayedPanel,
  ResultSheet,
} from './sheets';
import { useCombineRun, type CombineRun } from './use-combine-run';

/**
 * Combine on the phone (T-0547): a thin view over a server-run game (D14),
 * a page in the Play tab's stack, above the tab bar; the run lives on the
 * server, so leaving keeps it and opening again resumes it. The board
 * keeps the web's composition (D12): top bar, tip, level and missions,
 * history, the board, hold and helpers, then the tray in thumb reach.
 * Touch only (D17, D18): drag or tap-to-select, never keys.
 *
 * Params: `mode` = daily | endless, `theme` = a Combine theme code (endless;
 * the daily's theme comes from the server).
 */
export function CombineScreen() {
  const params = useLocalSearchParams<{ mode?: string; theme?: string }>();
  const mode: RunMode = params.mode === 'daily' ? 'daily' : 'endless';
  const theme = mode === 'daily' ? 'everything' : params.theme || 'everything';
  return (
    <>
      <Stack.Screen
        options={{
          title: mode === 'daily' ? 'Daily Combine' : 'Combine',
          headerRight: () => <NowPlayingHeaderChip exclude="combine" />,
        }}
      />
      <GestureHandlerRootView style={{ flex: 1 }}>
        {/* A new mode or theme is a new game. */}
        <Game key={`${mode}:${theme}`} mode={mode} theme={theme} />
      </GestureHandlerRootView>
    </>
  );
}

type SheetName = 'helpers' | 'mode' | 'more' | 'journey' | 'history' | 'howto' | 'result' | 'detail' | 'book';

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
  return { sheet, open, close, closeAll: () => set(null) };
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
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={c.muted} colors={[c.accent]} progressBackgroundColor={c.surface} />
      }>
      {height > 0 ? <View style={{ height }}>{children(height)}</View> : null}
    </ScrollView>
  );
}

function Game({ mode, theme }: { mode: RunMode; theme: string }) {
  const c = useTheme();
  const reduceMotion = useReducedMotion();
  const g = useCombineRun({ mode, theme, reduceMotion });
  const themes = useFetch(() => combineRunApi.themes(), []);
  const hover = useSharedValue(-1);
  const boardRef = useAnimatedRef<Animated.View>();
  const holdRef = useAnimatedRef<Animated.View>();
  const [dragSource, setDragSource] = useState<{ source: TileSource; slot: number } | null>(null);
  const [area, setArea] = useState({ w: 0, h: 0 });
  const sheets = useSheets();
  const [activeReady, setActiveReady] = useState<string | null>(null);
  const signedIn = !!useSession().user;
  /** The feedback sheet, seeded (a report) or blank (Send feedback). */
  const [feedback, setFeedback] = useState<FeedbackPrefill | 'blank' | null>(null);
  const openFeedback = (f: FeedbackPrefill | 'blank') => {
    sheets.closeAll();
    // A page sheet over a closing bottom sheet: wait like useSheets does.
    setTimeout(() => setFeedback(f), SHEET_GAP_MS);
  };

  // The result goes up once the run is banked (after any sheet that was open).
  const resultKey = g.result ? `${g.result.final.score}:${g.result.final.moves}` : null;
  useEffect(() => {
    if (resultKey) sheets.open('result');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultKey]);

  const v = g.view;
  const drag: DragShared = { hover, boardRef, holdRef, n: v?.n ?? 6 };
  const active = dragSource ?? g.selected;
  const preview = active ? (g.aff.targets[`${active.source}:${active.slot}`] ?? null) : null;
  const pickMode = (m: RunMode, t: string) => router.setParams({ mode: m, theme: t });
  const openItem = (id: string) => {
    g.openItem(id);
    sheets.open('detail');
  };
  const openBook = () => {
    g.openBook();
    sheets.open('book');
  };

  const banner = g.banner ? (
    <Pressable onPress={g.dismissBanner} accessibilityRole="button" accessibilityHint="Dismiss" style={[styles.banner, { borderColor: c.ink, backgroundColor: c.surface }]}>
      <Text style={{ flex: 1, fontSize: 13, color: c.ink }}>{g.banner}</Text>
      <Text style={{ color: c.muted, fontSize: 18 }}>×</Text>
    </Pressable>
  ) : null;

  if (g.phase === 'loading' || g.phase === 'error' || g.phase === 'played' || !v) {
    return (
      <View style={[styles.fill, { backgroundColor: c.bg }]}>
        <SafeArea>
          <PullFrame g={g} locked={false}>
            {() => (
              <View style={[styles.fill, styles.center]}>
                {banner}
                {g.phase === 'played' ? (
                  <View style={styles.column}>
                    <PlayedPanel played={g.played} colors={c} onShare={() => void g.share()} onEndless={() => pickMode('endless', 'everything')} />
                  </View>
                ) : g.phase === 'error' ? (
                  <View style={[styles.column, { gap: 12 }]}>
                    <Text variant="muted">{g.error}</Text>
                    <CbButton label="Try again" onPress={g.retry} colors={c} />
                  </View>
                ) : (
                  <ActivityIndicator color={c.ink} />
                )}
              </View>
            )}
          </PullFrame>
        </SafeArea>
        <TabBarProbe />
      </View>
    );
  }

  const helpersLeft =
    v.swaps + v.clears + v.hints + v.mv + v.shore + v.pluck + v.pulls + (v.chapter >= 2 ? 1 : 0) + (v.canUndo ? 1 : 0);
  const waitingStart = v.mode === 'daily' && !g.startedAt && !v.over;
  const ready = g.aff.ready ?? [];
  const lit = activeReady ? ready.find((r) => r.id === activeReady) ?? null : null;
  const hintIds = lit
    ? new Set([...lit.tray.map((i) => v.tray[i]), ...lit.hold.map((i) => v.hold[i])].filter((x): x is string => !!x))
    : g.hint?.using
      ? new Set([g.hint.using])
      : null;
  const rack = {
    view: v,
    items: g.items,
    selected: g.selected,
    canDrag: g.canDrag(),
    drag,
    colors: c,
    reduceMotion,
    hintIds,
    onSlotTap: g.tapSlot,
    onPickup: (source: TileSource, slot: number) => {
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

  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      {/* A tab scene: the tray sits above the tab bar and home indicator, and the
          board takes whatever height is left. Hit-testing measures the board and
          hold views themselves, so the tab bar is never a drop target. */}
      <SafeArea>
        <PullFrame g={g} locked={dragSource != null}>
          {() => (
            <View style={[styles.column, styles.game]}>
              {banner}
              <TopBar view={v} best={g.best} themeName={g.themeName} colors={c} onMode={() => sheets.open('mode')} onMore={() => sheets.open('more')} />
              <TipLine
                view={v}
                notice={g.notice}
                selected={active != null}
                preview={preview}
                helperMode={g.helperMode}
                moveFrom={g.moveFrom}
                colors={c}
              />
              <Progress view={v} items={g.items} colors={c} onOpen={() => sheets.open('journey')} />
              <HistoryRow view={v} items={g.items} pulling={g.helperMode === 'pull'} colors={c} onOpen={() => sheets.open('history')} />
              <View style={styles.boardArea} onLayout={(e) => setArea({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
                {Math.min(area.w, area.h) >= 160 ? (
                  <Board
                    view={v}
                    items={g.items}
                    fx={g.fx}
                    preview={preview}
                    pendingCell={g.pendingCell}
                    promote={g.aff.promote}
                    helperMode={g.helperMode}
                    moveFrom={g.moveFrom}
                    hintCells={lit ? lit.board : (g.hint?.cells ?? null)}
                    promoteN={g.aff.promoteN}
                    drag={drag}
                    boardRef={boardRef}
                    size={Math.min(area.w, area.h)}
                    colors={c}
                    reduceMotion={reduceMotion}
                    onCellTap={g.tapCell}
                    onCellInfo={(cell) => {
                      const id = v.board[cell];
                      if (id) openItem(id);
                    }}
                  />
                ) : null}
                {v.choosing ? (
                  <View style={styles.overlay}>
                    <ChoicePanel view={v} items={g.items} colors={c} onChoose={g.choose} onCancel={g.cancelChoice} />
                  </View>
                ) : null}
                {waitingStart ? (
                  // The commitment gate covers the board, so the tray can't be peeked at first.
                  <ScrollView contentInsetAdjustmentBehavior="never" style={[styles.cover, { backgroundColor: c.bg }]} contentContainerStyle={styles.gate}>
                    <DailyStartPanel view={v} items={g.items} colors={c} onStart={() => void g.startDaily()} onNotReady={() => router.back()} />
                  </ScrollView>
                ) : null}
              </View>
              {waitingStart ? null : v.over ? (
                <View style={styles.overRow}>
                  <CbButton
                    label={g.finishing ? 'Banking…' : g.result ? 'Results' : 'Bank run'}
                    primary
                    disabled={g.finishing}
                    onPress={() => (g.result ? sheets.open('result') : g.bank())}
                    colors={c}
                    testID="combine-results"
                  />
                  <CbButton label={mode === 'daily' ? 'Play endless' : 'Play again'} onPress={mode === 'daily' ? () => pickMode('endless', 'everything') : g.playAgain} colors={c} />
                </View>
              ) : (
                <>
                  <HoldRow
                    {...rack}
                    holdRef={holdRef}
                    helpersLeft={helpersLeft}
                    modeActive={g.helperMode != null}
                    onHelpers={() => {
                      if (g.helperMode) g.setHelperMode(null);
                      else sheets.open('helpers');
                    }}
                    onHoldTap={() => g.selected?.source === 'tray' && g.toHold(g.selected.slot)}
                    ready={ready}
                    activeReady={lit ? activeReady : null}
                    onReady={setActiveReady}
                  />
                  <Tray {...rack} width={area.w + 2 * Spacing.three} />
                </>
              )}
            </View>
          )}
        </PullFrame>
      </SafeArea>
      <TabBarProbe />
      <FeedbackSheet
        open={feedback != null}
        initial={feedback && feedback !== 'blank' ? feedback : undefined}
        onDismiss={() => setFeedback(null)}
        url={siteUrl('/combine')}
      />
      <ToastStack
        toasts={g.toasts}
        hint={g.hint}
        items={g.items}
        colors={c}
        onDismiss={g.dismissToast}
        onDismissHint={g.dismissHint}
        react={{
          signedIn,
          onReport: (payload) => openFeedback({ type: 'report', payload }),
          onSignIn: () => router.push('/account'),
        }}
      />

      <HelpersSheet open={sheets.sheet === 'helpers'} onClose={() => sheets.close('helpers')} view={v} colors={c} onHelper={g.helper} />
      <ModeSheet
        open={sheets.sheet === 'mode'}
        onClose={() => sheets.close('mode')}
        themes={themes.data ?? []}
        current={{ mode, theme }}
        colors={c}
        onPick={pickMode}
      />
      <MoreSheet
        open={sheets.sheet === 'more'}
        onClose={() => sheets.close('more')}
        canEnd={!v.over && v.moves > 0}
        colors={c}
        onEnd={g.endRun}
        onBook={openBook}
        onHelp={() => sheets.open('howto')}
        onTutorial={null}
        onFeedback={() => openFeedback('blank')}
      />
      <HowToSheet
        open={sheets.sheet === 'howto'}
        onClose={() => sheets.close('howto')}
        mode={v.mode}
        missions={v.missions != null}
        themeName={g.themeName}
        colors={c}
      />
      <HistorySheet
        open={sheets.sheet === 'history'}
        onClose={() => sheets.close('history')}
        view={v}
        items={g.items}
        colors={c}
        onItem={(id) => {
          if (g.helperMode === 'pull') {
            sheets.close('history');
            g.pull(id);
          } else openItem(id);
        }}
      />
      <JourneySheet
        open={sheets.sheet === 'journey'}
        onClose={() => sheets.close('journey')}
        view={v}
        items={g.items}
        colors={c}
        onItem={openItem}
        onBook={openBook}
      />
      <ItemDetailSheet
        open={sheets.sheet === 'detail'}
        onClose={() => {
          sheets.close('detail');
          g.closeItem();
        }}
        detail={g.detail}
        items={g.items}
        colors={c}
        canPull={!v.over}
        signedIn={signedIn}
        onReport={(payload) => {
          g.closeItem();
          openFeedback({ type: 'report', payload });
        }}
        onSignIn={() => {
          sheets.closeAll();
          router.push('/account');
        }}
        onPull={(id) => {
          sheets.closeAll();
          g.closeItem();
          g.pull(id, true);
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
          if (mode === 'daily') pickMode('endless', 'everything');
          else g.playAgain();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', padding: Spacing.four },
  column: { width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  game: { flex: 1, paddingHorizontal: Spacing.three, paddingTop: Spacing.two, paddingBottom: Spacing.two, gap: Spacing.two },
  boardArea: { flex: 1, minHeight: 200, alignItems: 'center', justifyContent: 'center' },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'center' },
  cover: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  gate: { flexGrow: 1, justifyContent: 'center', paddingVertical: 8 },
  overRow: { flexDirection: 'row', gap: 8, justifyContent: 'center', paddingVertical: 8 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderRadius: 6, padding: 10 },
});
