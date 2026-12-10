import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useAnimatedRef, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import type Animated from 'react-native-reanimated';

import { NowPlayingHeaderChip, TabBarProbe } from '@/components/now-playing-bar';
import { SafeArea } from '@/components/safe-area';
import { Text } from '@/components/text';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { deviceStore } from '@/lib/device-store';
import { useFetch } from '@/lib/use-fetch';

import { combineRunApi, type RunMode, type TileSource } from './api';
import { Board } from './board';
import type { DragShared } from './drag';
import { bestKey } from './format';
import { HintBanner, HistoryRow, Progress, TipLine, TopBar } from './hud';
import { HoldRow, Tray } from './rack';
import {
  CbButton,
  ChoicePanel,
  DailyStartPanel,
  HelpersSheet,
  JourneySheet,
  ModeSheet,
  MoreSheet,
  PlayedPanel,
  ResultSheet,
} from './sheets';
import { useCombineRun } from './use-combine-run';

/**
 * Combine on the phone (T-0547): a thin view over a server-run game (D14),
 * a page in the Play tab's stack, above the tab bar; the run lives on the
 * server, so leaving keeps it and opening again resumes it. The board
 * keeps the web's composition (D12): top bar, tip, level and missions,
 * history, the board, hold and helpers, then the tray in thumb reach.
 * Touch only (D17, D18): drag or tap-to-select, never keys.
 *
 * Params: `mode` = daily | endless, `theme` = a Combine theme code.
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
  const [width, setWidth] = useState(0);
  const [sheet, setSheet] = useState<'helpers' | 'mode' | 'more' | 'journey' | null>(null);
  const [resultOpen, setResultOpen] = useState(true);

  const v = g.view;
  const drag: DragShared = { hover, boardRef, holdRef, n: v?.n ?? 6 };
  const active = dragSource ?? g.selected;
  const preview = active ? (g.aff.targets[`${active.source}:${active.slot}`] ?? null) : null;
  const best = Number(deviceStore.get(bestKey(theme, mode)) ?? 0) || 0;
  const pickMode = (m: RunMode, t: string) => router.setParams({ mode: m, theme: t });

  if (g.phase === 'loading' || g.phase === 'error' || g.phase === 'played' || !v) {
    return (
      <SafeArea style={[styles.center, { backgroundColor: c.bg }]}>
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
      </SafeArea>
    );
  }

  const helpersLeft =
    v.swaps + v.clears + v.hints + v.mv + v.shore + v.pluck + v.pulls + (v.chapter >= 2 ? 1 : 0) + (v.canUndo ? 1 : 0);
  const waitingStart = v.mode === 'daily' && !g.startedAt && !v.over;
  const hintIds = g.hint?.using ? new Set([g.hint.using]) : null;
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
      g.dropTile(source, slot, cell);
    },
    onHoldDrop: (slot: number) => {
      setDragSource(null);
      g.toHold(slot);
    },
    onRelease: () => setDragSource(null),
  };

  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      {/* A tab scene: the tray sits above the tab bar and home indicator, and the
          board takes whatever height is left. Hit-testing measures the board and
          hold views themselves, so the tab bar is never a drop target. */}
      <SafeArea>
      <View style={[styles.column, styles.game]} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <TopBar view={v} best={best} themeName={g.themeName} colors={c} onMode={() => setSheet('mode')} onMore={() => setSheet('more')} />
        <TipLine
          view={v}
          notice={g.notice}
          selected={active != null}
          preview={preview}
          helperMode={g.helperMode}
          moveFrom={g.moveFrom}
          colors={c}
        />
        <Progress view={v} items={g.items} colors={c} onOpen={() => setSheet('journey')} />
        <HistoryRow view={v} items={g.items} pulling={g.helperMode === 'pull'} colors={c} onPull={g.pull} />
        {g.hint ? <HintBanner hint={g.hint} items={g.items} colors={c} onDismiss={g.dismissHint} /> : null}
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
              hintCells={g.hint?.cells ?? null}
              drag={drag}
              boardRef={boardRef}
              size={Math.min(area.w, area.h)}
              colors={c}
              reduceMotion={reduceMotion}
              onCellTap={g.tapCell}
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
            <CbButton label={g.finishing ? 'Banking…' : 'Results'} primary disabled={!g.result} onPress={() => setResultOpen(true)} colors={c} testID="combine-results" />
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
                else setSheet('helpers');
              }}
              onHoldTap={() => g.selected?.source === 'tray' && g.toHold(g.selected.slot)}
            />
            <Tray {...rack} width={width} />
          </>
        )}
      </View>
      </SafeArea>
      <TabBarProbe />

      <HelpersSheet open={sheet === 'helpers'} onClose={() => setSheet(null)} view={v} colors={c} onHelper={g.helper} />
      <ModeSheet
        open={sheet === 'mode'}
        onClose={() => setSheet(null)}
        themes={themes.data ?? []}
        current={{ mode, theme }}
        colors={c}
        onPick={pickMode}
      />
      <MoreSheet open={sheet === 'more'} onClose={() => setSheet(null)} canEnd={!v.over && v.moves > 0} colors={c} onEnd={g.endRun} />
      <JourneySheet open={sheet === 'journey'} onClose={() => setSheet(null)} view={v} items={g.items} colors={c} />
      <ResultSheet
        open={resultOpen && !!g.result}
        onClose={() => setResultOpen(false)}
        result={g.result}
        items={g.items}
        themeName={g.themeName}
        signedIn={g.handle != null}
        colors={c}
        onShare={() => void g.share()}
        onPlayAgain={() => {
          setResultOpen(true);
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
});
