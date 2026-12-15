import { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk, type Palette } from '@/constants/theme';

import type { CatalogItem, HintResult } from './api';
import { RecipeChip } from './chips';
import { cap } from './format';
import { ReactionButtons } from './reactions';
import { Spot } from './spot';
import { TileFace } from './tile';

/**
 * The web's board toasts (src/components/combine/board-parts/toasts.tsx,
 * T-0486), same copy and look: a column centred on the screen, at most
 * three, the chapter celebration first. Each closes on tap; the
 * controller times out the discovery (4.6 s) and notices (5.2 s) like the
 * web, and clears them all on the next move.
 */

export interface DiscoveryToastData {
  out: string;
  recipe: string[];
  firstLifetime: boolean;
  fact: string | null;
  recipeId?: string;
}
export interface ChapterToastData {
  chapter: number;
  levels: boolean;
  grants: Partial<Record<'mv' | 'swap' | 'clear' | 'hint' | 'shore' | 'pluck' | 'pull', number>>;
}
export interface NoticeToastData {
  kicker?: string;
  title: string;
  body: string;
}
export interface Toasts {
  chapter: ChapterToastData | null;
  discovery: DiscoveryToastData | null;
  notice: NoticeToastData | null;
}
/** Reactions on the discovery card: signed-in votes, a seeded report. */
export interface ToastReact {
  signedIn: boolean;
  onReport: (payload: Record<string, unknown>) => void;
  onSignIn: () => void;
}
export const NO_TOASTS: Toasts = { chapter: null, discovery: null, notice: null };

/** The web's `mdin`: drop in 6px and fade, 250 ms. */
function useDropIn(ms = 250) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.set(withTiming(1, { duration: ms }));
  }, [t, ms]);
  return useAnimatedStyle(() => ({ opacity: t.get(), transform: [{ translateY: -6 * (1 - t.get()) }] }));
}

function Card({
  children,
  style,
  onPress,
  label,
}: {
  children: React.ReactNode;
  style: object;
  onPress: () => void;
  label: string;
}) {
  const drop = useDropIn();
  // The whole card closes on tap, but it can hold buttons of its own (the
  // reactions), so the tap target sits behind the content rather than
  // around it: no button inside a button.
  return (
    <Animated.View style={drop}>
      <View style={[styles.card, style]} accessibilityLiveRegion="polite">
        <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} accessibilityHint="Closes" style={StyleSheet.absoluteFill} />
        <View style={styles.cardBody} pointerEvents="box-none">
          {children}
        </View>
      </View>
    </Animated.View>
  );
}

function DiscoveryToast({
  d,
  items,
  colors,
  onDismiss,
  react,
}: {
  d: DiscoveryToastData;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  onDismiss: () => void;
  react?: ToastReact;
}) {
  const item = items.get(d.out);
  const pic = useSharedValue(0.5);
  useEffect(() => {
    // cbdiscpicpulse: .5 → 1.14 → 1 over 550 ms.
    pic.set(withSequence(withTiming(1.14, { duration: 300 }), withSpring(1, { damping: 12, stiffness: 220 })));
  }, [pic]);
  const picStyle = useAnimatedStyle(() => ({ transform: [{ scale: pic.get() }] }));
  if (!item) return null;
  const kicker = d.firstLifetime ? 'First time! · tap to close' : 'New discovery · tap to close';
  return (
    <Card
      onPress={onDismiss}
      label={`${d.firstLifetime ? 'First time' : 'New discovery'}: ${cap(item.name)}`}
      style={[
        { backgroundColor: TierFill.M, borderColor: TileInk },
        d.firstLifetime && { boxShadow: `4px 4px 0 ${TileInk}, 0 0 0 3px rgba(17,20,23,0.5)` },
      ]}>
      <Animated.View style={picStyle} pointerEvents="none">
        <TileFace item={item} size={48} label={false} classic bare style={styles.bare} />
      </Animated.View>
      <View style={styles.body} pointerEvents="box-none">
        <View pointerEvents="none">
          <Text style={styles.k}>{kicker}</Text>
          <Text style={styles.b}>{cap(item.name)}</Text>
          <View style={{ marginTop: 6 }}>
            <RecipeChip parts={d.recipe} out={d.out} items={items} colors={colors} ghost />
          </View>
          {d.fact ? <Text style={styles.p}>{d.fact}</Text> : null}
        </View>
        {react && d.recipeId ? (
          <View style={{ marginTop: 8 }}>
            <ReactionButtons
              target="recipe"
              id={d.recipeId}
              signedIn={react.signedIn}
              colors={colors}
              ink={TileInk}
              onReport={() => {
                onDismiss();
                react.onReport({
                  category: 'recipe_wrong',
                  itemId: d.out,
                  recipeInputs: d.recipe.map((id) => items.get(id)?.name).filter(Boolean),
                  itemName: item.name,
                });
              }}
              onSignInNeeded={react.onSignIn}
            />
          </View>
        ) : null}
      </View>
    </Card>
  );
}

function ChapterToast({ t, onDismiss }: { t: ChapterToastData; onDismiss: () => void }) {
  const g = t.grants;
  const bits = (
    [
      ['mv', 'move'],
      ['swap', 'swap'],
      ['clear', 'clear'],
      ['hint', 'hint'],
      ['shore', 'shore'],
      ['pluck', 'stash'],
      ['pull', 'pull'],
    ] as const
  )
    .filter(([k]) => (g[k] ?? 0) > 0)
    .map(([k, w]) => `${g[k]} ${w}`);
  return (
    <Card
      onPress={onDismiss}
      label={`${t.levels ? 'Level' : 'Chapter'} ${t.chapter + 1}`}
      style={[styles.big, { backgroundColor: TierFill.N, borderColor: TileInk }]}>
      <View style={styles.body} pointerEvents="none">
        <Text style={styles.k}>{t.levels ? 'Level up' : 'New chapter'} · tap to close</Text>
        <Text style={[styles.b, styles.bigB]}>
          {t.levels ? 'Level' : 'Chapter'} {t.chapter + 1}
        </Text>
        <Text style={[styles.p, { fontSize: 14 }]}>
          {t.levels ? 'Three missions done. Your hold has grown.' : 'New tiles will start turning up in your tray. Keep discovering.'}
        </Text>
        {bits.length ? <Text style={[styles.p, { fontSize: 14 }]}>Replenished: +{bits.join(', +')}.</Text> : null}
      </View>
    </Card>
  );
}

function NoticeToast({ n, colors, onDismiss }: { n: NoticeToastData; colors: Palette; onDismiss: () => void }) {
  return (
    <Card
      onPress={onDismiss}
      label={`${n.title}. ${n.body}`}
      style={{ backgroundColor: colors.surface, borderColor: colors.ink, borderWidth: 1.5, boxShadow: `3px 3px 0 ${colors.ink}` }}>
      <View style={styles.body} pointerEvents="none">
        <Text style={[styles.k, { color: colors.ink }]}>{n.kicker ?? 'Daily'} · tap to close</Text>
        <Text style={[styles.b, { fontSize: 16, color: colors.ink }]}>{n.title}</Text>
        <Text style={[styles.p, { color: colors.ink }]}>{n.body}</Text>
      </View>
    </Card>
  );
}

/** The web's HintToast. */
export function HintToast({ hint, items, colors, onDismiss }: { hint: HintResult; items: ReadonlyMap<string, CatalogItem>; colors: Palette; onDismiss: () => void }) {
  const item = items.get(hint.out);
  if (!item) return null;
  const using = hint.using ? items.get(hint.using) : null;
  const headline =
    hint.kind === 'ready'
      ? using
        ? `Drop ${cap(using.name)} on the board — it combines now.`
        : 'A combination is ready on the board.'
      : hint.kind === 'one-move'
        ? using
          ? `Place ${cap(using.name)} next to its match.`
          : 'One placement completes a combination.'
        : 'Nothing fits right now. Try this:';
  const footer = hint.kind === 'teach' ? 'Keep the pieces you have, and watch your tray for the rest.' : 'Tap to close.';
  return (
    <Card onPress={onDismiss} label={`Hint. ${headline}`} style={{ backgroundColor: TierFill.M, borderColor: TileInk }}>
      <View pointerEvents="none">
        <TileFace item={item} size={48} label={false} classic bare style={styles.bare} />
      </View>
      <View style={styles.body} pointerEvents="none">
        <Text style={styles.k}>Hint · tap to close</Text>
        <Text style={[styles.b, { fontSize: 17 }]}>{headline}</Text>
        <View style={{ marginTop: 6 }}>
          <RecipeChip parts={hint.recipe} out={hint.out} items={items} colors={colors} ghost />
        </View>
        <Text style={styles.p}>{footer}</Text>
      </View>
    </Card>
  );
}

/** The stack, centred over the screen; touches pass through around it. */
export function ToastStack({
  toasts,
  hint,
  items,
  colors,
  onDismiss,
  onDismissHint,
  react,
  spotDiscovery = false,
}: {
  react?: ToastReact;
  /** The tutorial's spotlight on the discovery card. */
  spotDiscovery?: boolean;
  toasts: Toasts;
  hint: HintResult | null;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  onDismiss: (k: keyof Toasts) => void;
  onDismissHint: () => void;
}) {
  const list = [
    toasts.chapter ? <ChapterToast key="chapter" t={toasts.chapter} onDismiss={() => onDismiss('chapter')} /> : null,
    toasts.discovery ? (
      <Spot key="discovery" on={spotDiscovery} colors={colors} radius={8}>
        <DiscoveryToast d={toasts.discovery} items={items} colors={colors} react={react} onDismiss={() => onDismiss('discovery')} />
      </Spot>
    ) : null,
    hint ? <HintToast key="hint" hint={hint} items={items} colors={colors} onDismiss={onDismissHint} /> : null,
    toasts.notice ? <NoticeToast key="notice" n={toasts.notice} colors={colors} onDismiss={() => onDismiss('notice')} /> : null,
  ]
    .filter(Boolean)
    .slice(0, 3);
  if (!list.length) return null;
  return (
    <View pointerEvents="box-none" style={styles.host}>
      <ScrollView style={styles.col} contentContainerStyle={styles.colInner} pointerEvents="box-none" scrollEnabled={list.length > 1}>
        {list}
      </ScrollView>
    </View>
  );
}

/**
 * An alert toast (T-0582): connection problems, a rescued run, a load
 * error. It floats at the top of the game area, just under the header, over
 * the content, so it never moves the board. Tap or swipe it up to dismiss;
 * the controller hides it after a few seconds unless it asks for a retry.
 * VoiceOver hears it (live region; the controller also announces it). An
 * optional action button (a load error's "Try again") sits at its end.
 */
export function AlertToast({
  text,
  colors: c,
  onDismiss,
  action,
}: {
  text: string;
  colors: Palette;
  onDismiss: () => void;
  action?: { label: string; onPress: () => void };
}) {
  const drop = useDropIn();
  const y = useSharedValue(0);
  const pan = usePanGesture({
    minDistance: 6,
    onUpdate: (e) => {
      'worklet';
      y.set(Math.min(0, e.translationY));
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY < -24 || e.velocityY < -500) scheduleOnRN(onDismiss);
      else y.set(withTiming(0, { duration: 150 }));
    },
  });
  const follow = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }], opacity: 1 + y.get() / 80 }));
  return (
    <View pointerEvents="box-none" style={styles.alertHost}>
      <GestureDetector gesture={pan}>
        <Animated.View style={[drop, follow, styles.alertWrap]}>
          <View style={[styles.alert, { borderColor: c.ink, backgroundColor: c.surface }]} accessibilityLiveRegion="polite" testID="combine-alert">
            <Pressable
              onPress={onDismiss}
              accessibilityRole="button"
              accessibilityLabel={text}
              accessibilityHint="Dismisses"
              style={styles.alertBody}>
              <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, color: c.ink }}>{text}</Text>
              {action ? null : <Text style={{ color: c.muted, fontSize: 18, lineHeight: 18 }}>×</Text>}
            </Pressable>
            {action ? (
              <Pressable
                onPress={action.onPress}
                accessibilityRole="button"
                hitSlop={6}
                style={({ pressed }) => [styles.alertAction, { borderColor: c.ink, backgroundColor: pressed ? c.soft : c.bg }]}>
                <Text style={{ fontFamily: Fonts.bold, fontSize: 13, color: c.ink }}>{action.label}</Text>
              </Pressable>
            ) : null}
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  // Over the game area's top edge (the header sits above it), above sheets'
  // content but under the toasts' column.
  alertHost: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', paddingTop: 8, paddingHorizontal: 12, zIndex: 70 },
  alertWrap: { width: '100%', maxWidth: 460 },
  alert: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderRadius: 6, paddingRight: 10, boxShadow: `3px 3px 0 ${TileInk}` },
  alertBody: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, paddingLeft: 12, minHeight: 44 },
  alertAction: { minHeight: 36, paddingHorizontal: 12, borderWidth: 1.5, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  host: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', zIndex: 60 },
  col: { width: '100%', maxWidth: 460, maxHeight: '50%', flexGrow: 0 },
  colInner: { gap: 8, paddingTop: 5, paddingRight: 10, paddingBottom: 10, paddingLeft: 12 },
  card: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'flex-start',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderWidth: 2.5,
    borderRadius: 4,
    boxShadow: `4px 4px 0 ${TileInk}`,
  },
  cardBody: { flex: 1, flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  big: { paddingTop: 16, paddingHorizontal: 18, paddingBottom: 18, borderWidth: 3, boxShadow: `5px 5px 0 ${TileInk}, 0 0 0 4px rgba(17,20,23,0.3)` },
  bare: { borderWidth: 0, boxShadow: 'none', backgroundColor: 'transparent' },
  body: { flex: 1, minWidth: 0 },
  k: { fontFamily: Fonts.monoMedium, fontSize: 10, letterSpacing: 0.8, textTransform: 'uppercase', color: TileInk },
  b: { fontFamily: Fonts.bold, fontSize: 20, lineHeight: 22, color: TileInk },
  bigB: { fontSize: 26, lineHeight: 28 },
  p: { marginTop: 4, fontSize: 13, lineHeight: 17.5, color: TileInk },
});
