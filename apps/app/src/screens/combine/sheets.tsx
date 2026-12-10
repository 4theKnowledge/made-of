import { BottomSheet, RNHostView } from '@expo/ui';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, View, type StyleProp, type ViewStyle } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk, type Palette } from '@/constants/theme';
import { useSetting } from '@/lib/settings';

import type { CatalogItem, CombineTheme, CombineView } from './api';
import type { DailyShareSummary } from './core';
import { cap, formatDuration, missionLabel, missionReward, shortDay, START_LIVES, turnsLeft, WIPE_UNLOCK_CHAPTER } from './format';
import { Lives } from './hud';
import { TileFace } from './tile';
import type { HelperMode, Result } from './use-combine-run';

/** A button in the board's style (the web's `.cbh`). */
export function CbButton({
  label,
  onPress,
  primary,
  disabled,
  colors,
  style,
  testID,
}: {
  label: string;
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

export function Sheet({
  open,
  onClose,
  colors,
  label,
  children,
}: {
  open: boolean;
  onClose: () => void;
  colors: Palette;
  label: string;
  children: ReactNode;
}) {
  return (
    <BottomSheet isPresented={open} onDismiss={onClose} containerColor={colors.surface}>
      <RNHostView matchContents={{ vertical: true }}>
        <View style={styles.sheet} accessibilityLabel={label}>
          {children}
        </View>
      </RNHostView>
    </BottomSheet>
  );
}

type HelperKey = 'hint' | 'swap' | 'undo' | 'wipe' | HelperMode;

export function HelpersSheet({
  open,
  onClose,
  view,
  colors,
  onHelper,
}: {
  open: boolean;
  onClose: () => void;
  view: CombineView;
  colors: Palette;
  onHelper: (k: HelperKey) => void;
}) {
  const holdFull = !view.hold.some((h) => h == null);
  const boardEmpty = !view.board.some((b) => b != null);
  const wipe = view.chapter >= WIPE_UNLOCK_CHAPTER;
  const rows: { k: HelperKey; name: string; what: string; count: number | null; off: boolean }[] = [
    { k: 'hint', name: 'Hint', what: 'Point out a combo, new ones first. If nothing fits, it teaches a recipe.', count: view.hints, off: view.hints === 0 },
    { k: 'move', name: 'Move', what: 'Pick up a tile on the board and put it somewhere else. Not a turn.', count: view.mv, off: view.mv === 0 },
    { k: 'swap', name: 'Swap', what: 'Trade your three tiles for three new ones', count: view.swaps, off: view.swaps === 0 },
    { k: 'clear', name: 'Clear', what: 'Remove one tile from the board', count: view.clears, off: view.clears === 0 },
    { k: 'shore', name: 'Shore', what: 'Anchor a crumbling tile: it won’t crumble again.', count: view.shore, off: view.shore === 0 },
    { k: 'pluck', name: 'Pluck', what: 'Pull a tile off the board into hold. Not a turn.', count: view.pluck, off: view.pluck === 0 || holdFull || boardEmpty },
    {
      k: 'pull',
      name: 'Pull',
      what: 'Bring anything you’ve had this run into your hold. Uses a turn.',
      count: view.pulls,
      off: view.pulls === 0 || holdFull || view.history.length === 0,
    },
    {
      k: 'wipe',
      name: 'Wipe',
      what: wipe ? 'Clear the board and hold. Costs one chapter.' : `Unlocks at chapter ${WIPE_UNLOCK_CHAPTER + 1}.`,
      count: null,
      off: !wipe,
    },
    { k: 'undo', name: 'Undo', what: 'Take back your last tile. Can’t undo past a new discovery.', count: view.undos, off: !view.canUndo },
  ];
  return (
    <Sheet open={open} onClose={onClose} colors={colors} label="Helpers">
      <Text variant="kicker">Helpers</Text>
      {rows.map((r) => (
        <Pressable
          key={r.k}
          disabled={r.off}
          onPress={() => {
            onClose();
            onHelper(r.k);
          }}
          accessibilityRole="button"
          accessibilityLabel={`${r.name}. ${r.what}${r.count != null ? ` ${r.count} left.` : ''}`}
          accessibilityState={{ disabled: r.off }}
          style={({ pressed }) => [styles.row, { borderColor: colors.line, opacity: r.off ? 0.4 : 1, backgroundColor: pressed ? colors.soft : 'transparent' }]}>
          <View style={{ flex: 1, gap: 1 }}>
            <Text style={{ fontFamily: Fonts.bold, fontSize: 15, color: colors.ink }}>{r.name}</Text>
            <Text variant="muted" style={{ fontSize: 12.5, lineHeight: 17 }}>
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
}: {
  open: boolean;
  onClose: () => void;
  canEnd: boolean;
  colors: Palette;
  onEnd: () => void;
  onBook: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [sound, setSound] = useSetting('sound');
  const [haptics, setHaptics] = useSetting('haptics');
  const close = () => {
    setConfirm(false);
    onClose();
  };
  const toggle = (label: string, value: boolean, set: (v: boolean) => void) => (
    <View style={[styles.row, { borderColor: colors.line }]}>
      <Text style={{ flex: 1, fontFamily: Fonts.bold, fontSize: 15, color: colors.ink }}>{label}</Text>
      <Switch value={value} onValueChange={set} accessibilityLabel={label} trackColor={{ true: colors.accent }} />
    </View>
  );
  return (
    <Sheet open={open} onClose={close} colors={colors} label="More">
      <Text variant="kicker">More</Text>
      {confirm ? (
        <View style={{ gap: 10 }}>
          <Text style={{ fontFamily: Fonts.bold, fontSize: 16, color: colors.ink }}>End this run?</Text>
          <Text variant="muted">Your score is banked as it stands.</Text>
          <View style={styles.buttons}>
            <CbButton label="Keep playing" onPress={close} colors={colors} />
            <CbButton
              label="End run"
              primary
              colors={colors}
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
          {toggle('Sound', sound, setSound)}
          {toggle('Haptics', haptics, setHaptics)}
          <Text variant="kicker" style={{ marginTop: 6 }}>
            Run
          </Text>
          <Pressable
            onPress={onBook}
            accessibilityRole="button"
            accessibilityLabel="Open collection"
            testID="combine-more-book"
            style={({ pressed }) => [styles.row, { borderColor: colors.line, backgroundColor: pressed ? colors.soft : 'transparent' }]}>
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={{ fontFamily: Fonts.bold, fontSize: 15, color: colors.ink }}>Collection</Text>
              <Text variant="muted" style={{ fontSize: 12.5, lineHeight: 17 }}>
                Everything you’ve found
              </Text>
            </View>
          </Pressable>
          <Pressable
            onPress={() => setConfirm(true)}
            disabled={!canEnd}
            accessibilityRole="button"
            accessibilityLabel="End run and bank score"
            testID="combine-end"
            style={({ pressed }) => [
              styles.row,
              { borderColor: colors.line, opacity: canEnd ? 1 : 0.4, backgroundColor: pressed ? colors.soft : 'transparent' },
            ]}>
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={{ fontFamily: Fonts.bold, fontSize: 15, color: colors.ink }}>End run</Text>
              <Text variant="muted" style={{ fontSize: 12.5, lineHeight: 17 }}>
                Bank your score now
              </Text>
            </View>
          </Pressable>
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
  colors,
  onItem,
  onBook,
}: {
  open: boolean;
  onClose: () => void;
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  onItem: (id: string) => void;
  /** Open the collection book (the web's More → Collection). */
  onBook: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} colors={colors} label="Journey">
      {view.missions ? (
        <>
          <View style={styles.headRow}>
            <Text variant="heading">Level {view.chapter + 1}</Text>
            {view.lives != null ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Lives lives={view.lives} colors={colors} size={9} />
                <Text variant="mono" style={{ fontSize: 11 }}>
                  {view.lives}/{START_LIVES} lives
                </Text>
              </View>
            ) : null}
          </View>
          <Text variant="muted">Finish missions to level up. Run out of turns on one and it costs a life.</Text>
          {view.missions.map((m) => {
            const left = turnsLeft(m, view.moves);
            return (
              <View key={m.id} style={[styles.row, { borderColor: colors.line }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontFamily: Fonts.bold, color: colors.ink }}>{missionLabel(m, items)}</Text>
                  <Text variant="mono" style={{ fontSize: 11 }}>
                    {m.have}/{m.need} · {missionReward(m)}
                    {left != null ? ` · ${left} turns left` : ''}
                  </Text>
                </View>
              </View>
            );
          })}
          <Text variant="mono">{view.missionsDone} missions done this run</Text>
        </>
      ) : view.manifest ? (
        <>
          <Text variant="heading">Today’s list</Text>
          <ItemGrid ids={view.manifest} found={view.manifestFound} items={items} colors={colors} onItem={onItem} />
          {view.bonus && view.bonus.length > 0 ? (
            <>
              <Text variant="muted">Bonus · optional, harder, just for the stars</Text>
              <ItemGrid ids={view.bonus} found={view.bonusFound} items={items} colors={colors} onItem={onItem} />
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

/** Items to find, ticked when found (the web's ManifestGrid). */
export function ItemGrid({
  ids,
  found,
  items,
  colors,
  onItem,
}: {
  ids: string[];
  found: string[];
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  /** Tap an item: its detail card. */
  onItem?: (id: string) => void;
}) {
  const done = new Set(found);
  return (
    <View style={styles.grid}>
      {ids.map((id) => {
        const it = items.get(id);
        if (!it) return null;
        const got = done.has(id);
        return (
          <Pressable
            key={id}
            disabled={!onItem}
            onPress={() => onItem?.(id)}
            style={styles.gridItem}
            accessibilityRole={onItem ? 'button' : undefined}
            accessibilityLabel={`${cap(it.name)}${got ? ', found' : ''}`}>
            <TileFace item={it} size={52} label={false} faded={!got} />
            <Text numberOfLines={2} style={[styles.gridName, { color: got ? colors.ink : colors.muted }]}>
              {got ? '✓ ' : ''}
              {cap(it.name)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The engine is waiting for a choice: shown over the board, not dismissable unless cancellable. */
export function ChoicePanel({
  view,
  items,
  colors,
  onChoose,
  onCancel,
}: {
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  onChoose: (i: number) => void;
  onCancel: () => void;
}) {
  const c = view.choosing;
  if (!c) return null;
  const ingredients = c.kind === 'ingredients';
  return (
    <View style={[styles.panel, { borderColor: colors.ink, backgroundColor: colors.surface }]} accessibilityViewIsModal>
      <Text variant="kicker">{ingredients ? 'Which recipe?' : 'Make which?'}</Text>
      <Text variant="muted">{ingredients ? 'These tiles could combine more than one way.' : 'These make more than one thing. Pick one.'}</Text>
      <View style={styles.grid}>
        {c.options.map((o, i) => {
          const it = items.get(o.out);
          return (
            <Pressable
              key={i}
              onPress={() => onChoose(i)}
              accessibilityRole="button"
              accessibilityLabel={`Make ${cap(it?.name ?? 'this')}`}
              style={({ pressed }) => [styles.choice, { borderColor: colors.line, backgroundColor: pressed ? colors.soft : 'transparent' }]}>
              {it ? <TileFace item={it} size={64} /> : null}
              {ingredients ? (
                <Text variant="mono" numberOfLines={2} style={{ fontSize: 10, textAlign: 'center' }}>
                  {o.all.map((x) => items.get(x)?.name ?? '?').join(' + ')}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      {c.cancellable ? <CbButton label="Cancel" onPress={onCancel} colors={colors} /> : null}
    </View>
  );
}

/** The daily's commitment gate: the list first, the clock starts on Start. */
export function DailyStartPanel({
  view,
  items,
  colors,
  onStart,
  onNotReady,
}: {
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  onStart: () => void;
  onNotReady: () => void;
}) {
  const m = view.manifest ?? [];
  return (
    <View style={[styles.panel, { borderColor: colors.ink, backgroundColor: colors.surface }]} accessibilityViewIsModal testID="combine-daily-start">
      <Text variant="kicker">Daily · {view.daily ? shortDay(view.daily) : ''}</Text>
      <Text variant="heading">{m.length ? `Find these ${m.length}` : 'Ready?'}</Text>
      <Text variant="muted">Tap Start when you’re ready. The clock starts then.</Text>
      {m.length ? <ItemGrid ids={m} found={[]} items={items} colors={colors} /> : null}
      {view.bonus && view.bonus.length > 0 ? (
        <>
          <Text variant="muted">Bonus · optional, harder, just for the stars</Text>
          <ItemGrid ids={view.bonus} found={[]} items={items} colors={colors} />
        </>
      ) : null}
      <View style={styles.buttons}>
        <CbButton label="Not ready" onPress={onNotReady} colors={colors} />
        <CbButton label="Start" primary onPress={onStart} colors={colors} testID="combine-daily-go" />
      </View>
    </View>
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
  const found = s.found.filter((id) => items.has(id)).slice(-12).reverse();
  const rank = result.rank;
  return (
    <BottomSheet isPresented={open} onDismiss={onClose} containerColor={colors.surface} snapPoints={['full']}>
      <RNHostView matchContents={{ vertical: false }}>
        <ScrollView contentInsetAdjustmentBehavior="never" contentContainerStyle={styles.sheet} accessibilityLabel="Combine result" testID="combine-result">
          <View style={styles.headRow}>
            <Text variant="kicker" style={{ flex: 1 }}>
              {daily
                ? `${won ? 'Daily complete' : 'Daily stopped'} · ${s.daily}`
                : s.lives === 0
                  ? 'Out of lives'
                  : `${themeName} · run over`}
            </Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="View board" hitSlop={12}>
              <Text style={{ fontSize: 20, color: colors.muted }}>×</Text>
            </Pressable>
          </View>
          <Text style={[styles.resultBig, { color: colors.ink }]} testID="combine-result-score">
            {s.score.toLocaleString('en')}
          </Text>
          <Text variant="muted">
            {daily
              ? manifest.length > 0
                ? won
                  ? `Found every item in ${s.coreTurns ?? s.moves} turns.`
                  : `${s.manifestFound.length} / ${manifest.length} items found in ${s.moves} turns.`
                : `${s.found.length} discoveries in ${s.moves} turns.`
              : result.newBest
                ? 'A new best!'
                : result.best > s.score
                  ? `${(result.best - s.score).toLocaleString('en')} from best (${result.best.toLocaleString('en')}).`
                  : `You reached ${levels ? `level ${s.chapter + 1} with ${s.missionsDone} missions done` : `chapter ${s.chapter + 1}`}.`}
          </Text>
          {daily ? (
            <View style={[styles.rank, { borderColor: colors.ink }]}>
              <Text style={[styles.rankPos, { color: colors.ink }]}>
                {rank && typeof rank === 'object' ? `#${rank.position}` : rank === 'loading' ? '…' : '—'}
              </Text>
              <Text variant="muted">
                {!signedIn
                  ? 'Sign in to rank'
                  : rank && typeof rank === 'object'
                    ? `of ${rank.total} today`
                    : rank === 'loading'
                      ? 'ranking'
                      : rank === 'unranked'
                        ? 'not ranked'
                        : 'set a handle to rank'}
              </Text>
            </View>
          ) : null}
          <View style={styles.stats}>
            {(daily
              ? [
                  [String(s.coreTurns ?? s.moves), 'turns'],
                  [manifest.length ? `${s.manifestFound.length} / ${manifest.length}` : String(s.found.length), manifest.length ? 'found' : 'discoveries'],
                  [result.durationMs != null ? formatDuration(result.durationMs) : '—', 'time'],
                ]
              : [
                  [String(made), 'things made'],
                  [String(levels ? s.missionsDone : s.chapter + 1), levels ? 'missions done' : 'chapter reached'],
                  [String(s.found.length), 'new discoveries'],
                ]
            ).map(([v, k]) => (
              <View key={k} style={styles.stat}>
                <Text style={[styles.statV, { color: colors.ink }]}>{v}</Text>
                <Text variant="muted" style={{ fontSize: 12 }}>
                  {k}
                </Text>
              </View>
            ))}
          </View>
          {!daily && top.length > 0 ? (
            <>
              <Text variant="muted">Most made</Text>
              <View style={styles.grid}>
                {top.map(([id, n]) => (
                  <View key={id} style={styles.gridItem}>
                    <TileFace item={items.get(id)!} size={48} label={false} />
                    <Text variant="mono" style={{ fontSize: 11 }}>
                      ×{n}
                    </Text>
                  </View>
                ))}
              </View>
            </>
          ) : null}
          {daily && manifest.length > 0 ? (
            <>
              <Text variant="muted">Today’s list</Text>
              <ItemGrid ids={manifest} found={s.manifestFound} items={items} colors={colors} />
            </>
          ) : found.length > 0 ? (
            <>
              <Text variant="muted">New discoveries</Text>
              <View style={styles.found}>
                {found.map((id) => {
                  const it = items.get(id)!;
                  return (
                    <View key={id} style={[styles.foundChip, { borderColor: TileInk, backgroundColor: TierFill[it.tier] }]}>
                      <Text style={{ fontFamily: Fonts.medium, fontSize: 12, color: TileInk }}>{cap(it.name)}</Text>
                    </View>
                  );
                })}
              </View>
            </>
          ) : null}
          <View style={styles.buttons}>
            <CbButton label="Share" onPress={onShare} colors={colors} />
            <CbButton label={daily ? 'Play endless' : 'Play again'} primary onPress={onPlayAgain} colors={colors} testID="combine-play-again" />
          </View>
        </ScrollView>
      </RNHostView>
    </BottomSheet>
  );
}

/** Today's daily, already played on this device or account. */
export function PlayedPanel({
  played,
  colors,
  onShare,
  onEndless,
}: {
  played: DailyShareSummary | null;
  colors: Palette;
  onShare: () => void;
  onEndless: () => void;
}) {
  return (
    <View style={[styles.panel, { borderColor: colors.ink, backgroundColor: colors.surface }]} testID="combine-played">
      <Text variant="kicker">Daily · {played ? shortDay(played.key) : 'today'}</Text>
      <Text variant="heading">You’ve played today’s daily</Text>
      {played ? (
        <Text variant="muted">
          {played.coreSize ? `${played.coreFound} / ${played.coreSize} found in ${played.turns} turns.` : `${played.score} points.`} A new one opens at
          midnight.
        </Text>
      ) : (
        <Text variant="muted">A new one opens at midnight.</Text>
      )}
      <View style={styles.buttons}>
        {played ? <CbButton label="Share" onPress={onShare} colors={colors} /> : null}
        <CbButton label="Play endless" primary onPress={onEndless} colors={colors} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { padding: 20, paddingBottom: 32, gap: 10 },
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
  count: { fontFamily: Fonts.monoMedium, fontSize: 16 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  gridItem: { width: 64, alignItems: 'center', gap: 3 },
  gridName: { fontFamily: Fonts.medium, fontSize: 10.5, lineHeight: 13, textAlign: 'center' },
  panel: { borderWidth: 1.5, borderRadius: 8, padding: 16, gap: 10, boxShadow: `3px 3px 0 ${TileInk}` },
  choice: { alignItems: 'center', gap: 4, padding: 6, borderWidth: 1, borderRadius: 6, width: 92 },
  resultBig: { fontFamily: Fonts.monoMedium, fontSize: 44, lineHeight: 48 },
  rank: { flexDirection: 'row', alignItems: 'baseline', gap: 8, borderWidth: 1.5, borderRadius: 6, padding: 10 },
  rankPos: { fontFamily: Fonts.monoMedium, fontSize: 22 },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, gap: 2 },
  statV: { fontFamily: Fonts.monoMedium, fontSize: 20 },
  found: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  foundChip: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 },
});
