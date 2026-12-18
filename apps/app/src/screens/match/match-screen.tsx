/**
 * Forge (Recipe match until T-0832; T-0818): a match-3 style game on the knowledge base.
 * Admin only, all on the device: the engine and levels are shared pure
 * modules (packages/core/src/match), progress is a device setting, and
 * nothing goes to the server. See the engine's header for the rules.
 */
import { Stack } from 'expo-router';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';
import Animated, {
  FadeIn,
  LinearTransition,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
  ZoomIn,
  ZoomOut,
} from 'react-native-reanimated';

import { ItemTile } from '@/components/item-tile';
import { SafeArea } from '@/components/safe-area';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { haptic } from '@/lib/haptics';
import { Sheet, SheetHeader } from '@/screens/combine/sheets';
import { SoundHost } from '@/screens/combine/sound-sheet';
import { sfx } from '@/screens/combine/sound';
import { useSession } from '@/lib/session';
import { setSetting, useSetting } from '@/lib/settings';
import {
  adjacent,
  bonusRounds,
  chainDepth,
  chainMoves,
  goalProgress,
  hint,
  newGame,
  play,
  raiseStars,
  readStars,
  spareMoves,
  starNeeds,
  starsFor,
  type Cell,
  type MatchLevel,
  type MatchState,
  type Tile,
} from '../../../../../packages/core/src/match/engine';
import { MATCH_ITEMS, MATCH_LEVELS } from '../../../../../packages/core/src/match/levels';
import { recordWin, syncForge } from './progress-sync';
import { clearGame, savedGame, savedLevelId, saveGame } from './saved-level';

/** How long each kind of frame shows, in ms. */
const FRAME_MS = { swap: 160, combine: 280, settle: 260, shuffle: 420 } as const;
/** Idle this long while playing and the hint shows by itself (T-0821). */
const IDLE_HINT_MS = 6000;
/** Held this long without moving, a tile shows its name (T-0821). */
const HOLD_MS = 350;

const starText = (n: number) => '★'.repeat(n) + '☆'.repeat(3 - n);

export function MatchScreen() {
  const c = useTheme();
  const [cleared] = useSetting('matchCleared');
  const [stars] = useSetting('matchStars');
  const [levelIndex, setLevelIndex] = useState<number | null>(null);
  const level = levelIndex == null ? null : MATCH_LEVELS[levelIndex];
  // Progress follows the account, a guest's silent one included (T-0828).
  const session = useSession();
  const onAccount = session.status === 'ready' && (!!session.user || session.guest);
  useEffect(() => {
    if (onAccount && levelIndex == null) void syncForge();
  }, [onAccount, levelIndex]);

  return (
    <SafeArea style={{ backgroundColor: c.bg }}>
      {/* Combine's sound: the player's effects pack and music, muted by the Sound switch. */}
      <SoundHost colors={c} />
      {/* In a level, a swipe on the board is a move: iOS's swipe back (from anywhere on iOS 26) is off (T-0820). */}
      <Stack.Screen
        options={{
          title: level ? `${levelIndex! + 1}. ${level.title}` : 'Forge',
          gestureEnabled: !level,
          fullScreenGestureEnabled: !level,
        }}
      />
      {level ? (
        <Game
          key={`${level.id}-${levelIndex}`}
          level={level}
          hasNext={levelIndex! + 1 < MATCH_LEVELS.length}
          best={readStars(stars, levelIndex!)}
          onWin={(won) => {
            setSetting('matchCleared', Math.max(cleared, levelIndex! + 1));
            setSetting('matchStars', raiseStars(stars, levelIndex!, won));
            if (onAccount) recordWin(level.id, won);
          }}
          onNext={() => setLevelIndex(levelIndex! + 1)}
          onLevels={() => setLevelIndex(null)}
        />
      ) : (
        <LevelList cleared={cleared} stars={stars} onPick={setLevelIndex} />
      )}
    </SafeArea>
  );
}

function ItemIcon({ name, px }: { name: string; px: number }) {
  const it = MATCH_ITEMS[name];
  return <ItemTile name={name} tier={it?.tier ?? 'M'} symbol={it?.symbol ?? null} kind={it?.kind} px={px} flat />;
}

function LevelList({ cleared, stars, onPick }: { cleared: number; stars: string; onPick: (i: number) => void }) {
  const c = useTheme();
  // Read once per visit to the list: a level left part-way shows "In progress".
  const [inProgress] = useState(savedLevelId);
  return (
    <ScrollView contentContainerStyle={styles.list} contentInsetAdjustmentBehavior="never">
      <Text variant="muted">
        Swap two neighbouring tiles so a recipe’s ingredients line up side by side. They combine into what they make.
      </Text>
      {MATCH_LEVELS.map((level, i) => {
        const locked = i > cleared;
        const done = i < cleared;
        const going = level.id === inProgress;
        return (
          <Pressable
            key={level.id}
            disabled={locked}
            onPress={() => {
              haptic('pick');
              onPick(i);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Level ${i + 1}, ${level.title}${done ? `, cleared, ${readStars(stars, i)} of 3 stars` : locked ? ', locked' : ''}${going ? ', in progress' : ''}`}
            style={({ pressed }) => [
              styles.levelRow,
              { borderColor: c.ink, backgroundColor: pressed ? c.soft : done ? `${c.good}24` : c.surface, opacity: locked ? 0.45 : 1 },
            ]}>
            <Text style={[styles.levelNum, { color: c.ink }]}>{i + 1}</Text>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontFamily: Fonts.bold, color: c.ink }}>{level.title}</Text>
              <Text variant="mono">
                {level.goals.map((g) => `${g.count} ${g.item}`).join(' · ')} · {level.moves} moves
              </Text>
              {done ? <Text style={[styles.stars, { color: c.warn }]}>{starText(readStars(stars, i))}</Text> : null}
              {going ? (
                <Text variant="mono" style={{ color: c.accent }}>
                  In progress
                </Text>
              ) : null}
            </View>
            <View style={styles.goalIcons}>
              {level.goals.map((g) => (
                <ItemIcon key={g.item} name={g.item} px={30} />
              ))}
            </View>
            <Text variant="mono" style={{ width: 16, textAlign: 'right' }}>
              {done ? '✓' : locked ? '' : '›'}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function Game({
  level,
  hasNext,
  best,
  onWin,
  onNext,
  onLevels,
}: {
  level: MatchLevel;
  hasNext: boolean;
  /** Best stars on this level before this game. */
  best: number;
  onWin: (stars: number) => void;
  onNext: () => void;
  onLevels: () => void;
}) {
  const c = useTheme();
  const { width } = useWindowDimensions();
  // A level left part-way carries on where it was (T-0827).
  const [resumed] = useState(() => savedGame(level));
  const [state, setState] = useState<MatchState>(() => resumed ?? newGame(level, Date.now() % 2147483647));
  const [shown, setShown] = useState<(Tile | null)[][]>(state.board);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Cell | null>(null);
  const [hinted, setHinted] = useState<[Cell, Cell] | null>(null);
  // Said over the board when it reshuffles, so a new layout doesn't look like a reload.
  const [notice, setNotice] = useState<string | null>(resumed ? 'Carrying on where you left off' : null);
  useEffect(() => {
    if (!resumed) return;
    const t = setTimeout(() => setNotice(null), 1600);
    return () => clearTimeout(t);
  }, [resumed]);
  const [recipesOpen, setRecipesOpen] = useState(false);
  // An illegal swap wiggles both tiles: a fresh key each time replays it.
  const [shake, setShake] = useState<{ key: number; cells: [Cell, Cell] } | null>(null);
  // A cascade's running count over the board, "Chain ×3" (T-0822): a fresh key each round.
  const [callout, setCallout] = useState<{ key: number; text: string; big: boolean } | null>(null);
  // Press and hold: the held tile's name over it.
  const [peek, setPeek] = useState<Cell | null>(null);
  // Bumped by every touch, so the idle hint waits for a quiet board.
  const [touchedAt, setTouchedAt] = useState(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const size = state.size;
  // The recipe chips share one line, sized to fit; when tiles would drop
  // under 16 px (three- and four-ingredient recipes, T-0825) they take two.
  const chipRows = recipeRows(level, width);
  // The board takes the space left under the goals and recipes, square.
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  const boardPx = Math.floor(Math.min(width - 2 * Spacing.four, room ? room.h : width, 440));
  const cell = boardPx / size;

  const restart = () => {
    clearGame();
    const s = newGame(level, Date.now() % 2147483647);
    setState(s);
    setShown(s.board);
    setSelected(null);
    setHinted(null);
  };

  // The hint shows by itself after a quiet spell (not while a hint is already up).
  useEffect(() => {
    if (busy || state.status !== 'playing' || hinted || recipesOpen) return;
    const t = setTimeout(() => setHinted(hint(level, state)), IDLE_HINT_MS);
    return () => clearTimeout(t);
  }, [busy, state, hinted, recipesOpen, touchedAt, level]);

  const attempt = (a: Cell, b: Cell) => {
    if (busy || state.status !== 'playing') return;
    setSelected(null);
    setHinted(null);
    const out = play(level, state, a, b);
    if (!out) {
      haptic('wrong');
      sfx('nope');
      setShake({ key: Date.now(), cells: [a, b] });
      return;
    }
    // Saved before the animation, so leaving mid-cascade keeps the move.
    saveGame(level, out.state);
    haptic('move');
    sfx('place');
    const goals = new Set(level.goals.map((g) => g.item));
    // The call-out starts once the cascade runs past the level's own recipe chain.
    const depth = chainDepth(level);
    const bonusAt = bonusRounds(level);
    setBusy(true);
    let t = 0;
    for (const step of out.steps) {
      timers.current.push(
        setTimeout(() => {
          setShown(step.board);
          if (step.kind === 'shuffle') {
            sfx('crumble');
            setNotice('No moves left · shuffled');
          }
          if (step.kind === 'combine' && step.made) {
            const round = step.round ?? 1;
            // Each round of a cascade hits harder and rings higher.
            haptic(round === 1 ? 'made' : 'chain', round - 1);
            const made = step.made;
            sfx('fuse', Math.min(round, 4));
            if (made.some((m) => goals.has(m.item))) sfx('discover');
            if (round > depth) {
              const bonus = round === bonusAt;
              setCallout({ key: Date.now(), text: bonus ? `Chain ×${round} · +1 spare move` : `Chain ×${round}`, big: round >= bonusAt });
              if (bonus) sfx('star');
            }
          }
        }, t),
      );
      t += FRAME_MS[step.kind];
    }
    timers.current.push(
      setTimeout(() => {
        setState(out.state);
        setShown(out.state.board);
        setBusy(false);
        setCallout(null);
        if (out.steps.some((st) => st.kind === 'shuffle')) timers.current.push(setTimeout(() => setNotice(null), 1600));
        if (out.state.status === 'won') {
          haptic('coreComplete');
          sfx('complete');
          onWin(starsFor(level, out.state));
        } else if (out.state.status === 'lost') {
          haptic('gameOver');
          sfx('over');
        }
      }, t),
    );
  };

  // The board's own touch handlers: a swipe swaps towards its direction, a tap selects.
  const touch = useRef({
    start: null as Cell | null,
    x: 0,
    y: 0,
    fired: false,
    held: false,
    hold: null as ReturnType<typeof setTimeout> | null,
  });
  const endHold = () => {
    const t = touch.current;
    if (t.hold) clearTimeout(t.hold);
    t.hold = null;
  };
  const onGrant = (e: GestureResponderEvent) => {
    const { locationX, locationY, pageX, pageY } = e.nativeEvent;
    const r = Math.floor(locationY / cell);
    const col = Math.floor(locationX / cell);
    const start: Cell | null = r >= 0 && r < size && col >= 0 && col < size ? [r, col] : null;
    endHold();
    touch.current = { start, x: pageX, y: pageY, fired: false, held: false, hold: null };
    setTouchedAt(Date.now());
    if (start) {
      touch.current.hold = setTimeout(() => {
        const t = touch.current;
        if (t.fired) return;
        t.held = true;
        haptic('pick');
        setPeek(start);
      }, HOLD_MS);
    }
  };
  const onMove = (e: GestureResponderEvent) => {
    const t = touch.current;
    if (!t.start || t.fired) return;
    const dx = e.nativeEvent.pageX - t.x;
    const dy = e.nativeEvent.pageY - t.y;
    const far = cell * 0.35;
    if (Math.abs(dx) < far && Math.abs(dy) < far) return;
    if (t.held) return;
    t.fired = true;
    endHold();
    const [r, col] = t.start;
    const to: Cell = Math.abs(dx) > Math.abs(dy) ? [r, col + Math.sign(dx)] : [r + Math.sign(dy), col];
    if (to[0] < 0 || to[1] < 0 || to[0] >= size || to[1] >= size) return;
    attempt(t.start, to);
  };
  const onRelease = () => {
    const t = touch.current;
    endHold();
    if (t.held) {
      setPeek(null);
      return;
    }
    if (!t.start || t.fired || busy) return;
    if (selected && adjacent(selected, t.start)) attempt(selected, t.start);
    else if (selected && selected[0] === t.start[0] && selected[1] === t.start[1]) setSelected(null);
    else {
      haptic('pick');
      setSelected(t.start);
    }
  };

  const progress = goalProgress(level, state);
  const tiles: { tile: Tile; r: number; c: number }[] = [];
  shown.forEach((row, r) => row.forEach((tile, col) => tile && tiles.push({ tile, r, c: col })));
  const ring = (cells: Cell[] | null, color: string) =>
    cells?.map(([r, col]) => (
      <View
        key={`${color}${r},${col}`}
        pointerEvents="none"
        style={[styles.ring, { left: col * cell, top: r * cell, width: cell, height: cell, borderColor: color }]}
      />
    ));

  return (
    <View style={styles.game}>
      <View style={[styles.hud, { borderColor: c.ink, backgroundColor: c.surface }]}>
        <View style={styles.moves}>
          <Text style={[styles.movesNum, { color: state.movesLeft <= 3 ? c.bad : c.ink }]}>{state.movesLeft}</Text>
          <Text variant="mono">moves</Text>
        </View>
        <View style={styles.goals}>
          {progress.map((g) => (
            <View key={g.item} style={styles.goal} accessibilityLabel={`${g.item}: ${g.have} of ${g.count}`}>
              <ItemIcon name={g.item} px={36} />
              <Text variant="mono" style={{ color: g.have >= g.count ? c.good : c.ink }}>
                {g.have >= g.count ? '✓' : `${g.have}/${g.count}`}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {/* The level's recipes as tiles; a tap opens them with names (T-0820). */}
      <Pressable
        onPress={() => {
          haptic('pick');
          setRecipesOpen(true);
        }}
        accessibilityRole="button"
        accessibilityLabel={`Recipes: ${level.recipes.map((rc) => `${rc.parts.join(' and ')} make ${rc.makes}`).join('; ')}. Show names`}
        style={({ pressed }) => [styles.recipeRows, pressed && { opacity: 0.6 }]}>
        {chipRows.rows.map((row, i) => (
          <View key={i} style={styles.recipes}>
            {row.map((rc) => (
              <View key={rc.makes} style={[styles.recipe, { borderColor: c.line, backgroundColor: c.surface }]}>
                {rc.parts.map((part, j) => (
                  <Fragment key={part}>
                    {j > 0 ? (
                      <Text variant="mono" style={styles.sign}>
                        +
                      </Text>
                    ) : null}
                    <ItemIcon name={part} px={chipRows.px} />
                  </Fragment>
                ))}
                <Text variant="mono" style={styles.sign}>
                  →
                </Text>
                <ItemIcon name={rc.makes} px={chipRows.px} />
              </View>
            ))}
          </View>
        ))}
      </Pressable>
      <RecipesSheet level={level} open={recipesOpen} onClose={() => setRecipesOpen(false)} />

      <View
        style={styles.boardRoom}
        onLayout={(e) => setRoom({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        {room ? (
          <View
            onStartShouldSetResponder={() => true}
            onMoveShouldSetResponder={() => true}
            onResponderTerminationRequest={() => false}
            onResponderGrant={onGrant}
            onResponderMove={onMove}
            onResponderRelease={onRelease}
            style={[styles.board, { width: boardPx, height: boardPx, backgroundColor: c.soft, borderColor: c.ink }]}
            accessibilityLabel="Board">
            {tiles.map(({ tile, r, c: col }) => (
              <Animated.View
                key={tile.id}
                pointerEvents="none"
                layout={LinearTransition.duration(220)}
                entering={ZoomIn.duration(200)}
                exiting={ZoomOut.duration(180)}
                style={[styles.cell, { left: col * cell, top: r * cell, width: cell, height: cell }]}>
                <Shake
                  trigger={
                    shake && shake.cells.some(([sr, sc]) => sr === r && sc === col) ? shake.key : 0
                  }>
                  <ItemIcon name={tile.item} px={cell - 4} />
                </Shake>
              </Animated.View>
            ))}
            {ring(selected ? [selected] : null, c.accent)}
            {ring(hinted, c.warn)}
            {peek && shown[peek[0]]?.[peek[1]] ? (
              <View
                pointerEvents="none"
                style={[styles.popup, { left: peek[1] * cell - cell, top: Math.max(0, peek[0] * cell - 22), width: cell * 3 }]}>
                <Text numberOfLines={1} style={[styles.peekText, { color: c.bg, backgroundColor: c.ink }]}>
                  {shown[peek[0]][peek[1]]!.item}
                </Text>
              </View>
            ) : null}
            {callout ? (
              <Animated.View key={callout.key} entering={ZoomIn.duration(160)} pointerEvents="none" style={styles.calloutWrap}>
                <Text
                  style={[
                    styles.callout,
                    callout.big && styles.calloutBig,
                    { color: callout.big ? c.bg : c.ink, backgroundColor: callout.big ? c.accent : c.surface, borderColor: c.ink },
                  ]}>
                  {callout.text}
                </Text>
              </Animated.View>
            ) : null}
            {notice ? (
              <Animated.View entering={FadeIn.duration(150)} pointerEvents="none" style={styles.noticeWrap}>
                <Text style={[styles.notice, { color: c.ink, backgroundColor: c.surface, borderColor: c.ink }]}>{notice}</Text>
              </Animated.View>
            ) : null}
          </View>
        ) : null}
      </View>

      <View style={styles.actions}>
        <Button
          label="Hint"
          disabled={busy || state.status !== 'playing'}
          onPress={() => {
            haptic('hint');
            setHinted(hint(level, state));
          }}
        />
        <Button label="Restart" disabled={busy} onPress={restart} />
      </View>

      {state.status !== 'playing' && !busy ? (
        <Animated.View entering={FadeIn.duration(200)} style={[styles.end, { backgroundColor: c.surface, borderColor: c.ink }]}>
          <Text variant="heading">{state.status === 'won' ? 'Level complete' : 'Out of moves'}</Text>
          {state.status === 'won' ? (
            <Text
              style={[styles.endStars, { color: c.warn }]}
              accessibilityLabel={`${starsFor(level, state)} of 3 stars${starsFor(level, state) > best && best > 0 ? ', a new best' : ''}`}>
              {starText(starsFor(level, state))}
            </Text>
          ) : null}
          <Text variant="muted" style={{ textAlign: 'center' }}>
            {state.status === 'won' ? endNote(level, state) : progress.map((g) => `${g.have}/${g.count} ${g.item}`).join(' · ')}
          </Text>
          <View style={styles.actions}>
            {state.status === 'won' && hasNext ? <Button label="Next level" primary onPress={onNext} /> : null}
            {state.status === 'lost' ? <Button label="Try again" primary onPress={restart} /> : null}
            <Button label="Levels" onPress={onLevels} />
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}

/** One row of recipe chips is kept only while its icons stay this big (T-0835: 16 px squeezed Birthday's four chips edge to edge). */
const ONE_ROW_MIN_PX = 20;

/**
 * The recipe chips in one row, or two when one would shrink tiles under
 * ONE_ROW_MIN_PX. A chip's signs, padding and border take about 10 + 12 a sign.
 */
function recipeRows(level: MatchLevel, width: number): { rows: MatchLevel['recipes'][]; px: number } {
  const fit = (row: MatchLevel['recipes']) => {
    const icons = row.reduce((n, rc) => n + rc.parts.length + 1, 0);
    const chrome = row.reduce((n, rc) => n + 10 + 12 * rc.parts.length, 0) + (row.length - 1) * Spacing.one;
    return Math.floor((width - 2 * Spacing.four - chrome) / icons);
  };
  const clamp = (px: number) => Math.max(14, Math.min(22, px));
  const all = level.recipes;
  if (all.length < 2 || fit(all) >= ONE_ROW_MIN_PX) return { rows: [all], px: clamp(fit(all)) };
  const half = Math.ceil(all.length / 2);
  const rows = [all.slice(0, half), all.slice(half)];
  return { rows, px: clamp(Math.min(...rows.map(fit))) };
}

/** "5 moves to spare, 2 from chains. 6 for the next star." */
function endNote(level: MatchLevel, state: MatchState): string {
  const spare = spareMoves(level, state);
  const chains = Math.min(chainMoves(level, state), spare - state.movesLeft);
  const stars = starsFor(level, state);
  return `${spare} ${spare === 1 ? 'move' : 'moves'} to spare${chains > 0 ? `, ${chains} from chains` : ''}.${
    stars < 3 ? ` ${starNeeds(level, stars === 2 ? 3 : 2)} for the next star.` : ''
  }`;
}

/** The level's recipes with every item named, and the tiles that make nothing here (T-0820). */
function RecipesSheet({ level, open, onClose }: { level: MatchLevel; open: boolean; onClose: () => void }) {
  const c = useTheme();
  const used = new Set(level.recipes.flatMap((rc) => rc.parts));
  const goals = new Set(level.goals.map((g) => g.item));
  const filler = level.base.filter((b) => !used.has(b));
  const part = (name: string) => (
    <View style={styles.sheetPart}>
      <ItemIcon name={name} px={32} />
      <Text style={{ fontFamily: goals.has(name) ? Fonts.bold : Fonts.body, color: c.ink }}>{name}</Text>
    </View>
  );
  return (
    <Sheet open={open} onClose={onClose} colors={c} label="Recipes">
      <SheetHeader
        kicker={`Recipes · ${level.title}`}
        title="What combines"
        note="Line them up side by side, in a row or a column, in any order. What they make can combine again."
        colors={c}
      />
      {level.recipes.map((rc) => (
        <View key={rc.makes} style={styles.sheetRow}>
          {rc.parts.map((name, j) => (
            <Fragment key={name}>
              {j > 0 ? <Text variant="mono">+</Text> : null}
              {part(name)}
            </Fragment>
          ))}
          <Text variant="mono">→</Text>
          {part(rc.makes)}
        </View>
      ))}
      {filler.length ? (
        <View style={styles.sheetRow}>
          <Text variant="muted">Makes nothing here:</Text>
          {filler.map((f) => (
            <View key={f}>{part(f)}</View>
          ))}
        </View>
      ) : null}
    </Sheet>
  );
}

/** Wiggles its child sideways whenever `trigger` changes to a new non-zero value. */
function Shake({ trigger, children }: { trigger: number; children: ReactNode }) {
  const x = useSharedValue(0);
  useEffect(() => {
    if (!trigger) return;
    x.value = withSequence(
      withTiming(-6, { duration: 50 }),
      withTiming(6, { duration: 60 }),
      withTiming(-4, { duration: 60 }),
      withTiming(4, { duration: 60 }),
      withTiming(0, { duration: 50 }),
    );
  }, [trigger, x]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

function Button({ label, onPress, disabled, primary }: { label: string; onPress: () => void; disabled?: boolean; primary?: boolean }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.button,
        { borderColor: c.ink, backgroundColor: primary ? c.ink : c.surface, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
      ]}>
      <Text style={{ fontFamily: Fonts.bold, color: primary ? c.bg : c.ink }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { padding: Spacing.four, gap: Spacing.three },
  levelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    padding: Spacing.three,
    borderWidth: Border.width,
    borderRadius: Border.radius,
  },
  levelNum: { fontFamily: Fonts.heavy, fontSize: 22, width: 28, textAlign: 'center' },
  goalIcons: { flexDirection: 'row', gap: Spacing.one },
  game: { flex: 1, alignItems: 'center', paddingVertical: Spacing.three, gap: Spacing.three },
  hud: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.four,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.four,
    borderWidth: Border.width,
    borderRadius: Border.radius,
  },
  moves: { alignItems: 'center' },
  movesNum: { fontFamily: Fonts.heavy, fontSize: 28, lineHeight: 32 },
  goals: { flexDirection: 'row', gap: Spacing.four },
  goal: { alignItems: 'center', gap: 2 },
  recipeRows: { gap: Spacing.one, alignItems: 'center' },
  recipes: { flexDirection: 'row', justifyContent: 'center', gap: Spacing.one, paddingHorizontal: Spacing.four },
  sign: { fontSize: 12, lineHeight: 16 },
  stars: { fontSize: 14, letterSpacing: 2 },
  endStars: { fontSize: 32, letterSpacing: 6 },
  peekText: {
    fontFamily: Fonts.bold,
    fontSize: 13,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: Border.radius,
    overflow: 'hidden',
  },
  calloutWrap: { position: 'absolute', left: 0, right: 0, top: '12%', alignItems: 'center' },
  callout: {
    fontFamily: Fonts.heavy,
    fontSize: 18,
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.three,
    borderWidth: Border.width,
    borderRadius: Border.radius,
    overflow: 'hidden',
  },
  calloutBig: { fontSize: 22 },
  noticeWrap: { position: 'absolute', left: 0, right: 0, top: '45%', alignItems: 'center' },
  notice: {
    fontFamily: Fonts.bold,
    fontSize: 14,
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.three,
    borderWidth: Border.width,
    borderRadius: Border.radius,
    overflow: 'hidden',
  },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, flexWrap: 'wrap' },
  sheetPart: { flexDirection: 'row', alignItems: 'center', gap: Spacing.one },
  recipe: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 3,
    paddingHorizontal: Spacing.one,
    borderWidth: 1,
    borderRadius: Border.radius,
  },
  boardRoom: { flex: 1, alignSelf: 'stretch', alignItems: 'center' },
  board: { borderWidth: Border.width, borderRadius: Border.radius, overflow: 'hidden', userSelect: 'none' },
  cell: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', borderWidth: 3, borderRadius: Border.radius },
  popup: { position: 'absolute', alignItems: 'center' },
  actions: { flexDirection: 'row', gap: Spacing.three, justifyContent: 'center' },
  button: {
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.four,
    borderWidth: Border.width,
    borderRadius: Border.radius,
  },
  end: {
    position: 'absolute',
    left: Spacing.four,
    right: Spacing.four,
    top: '30%',
    padding: Spacing.five,
    gap: Spacing.three,
    alignItems: 'center',
    borderWidth: Border.width,
    borderRadius: Border.radius,
  },
});
