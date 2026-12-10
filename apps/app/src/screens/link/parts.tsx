/**
 * Link's building blocks (T-0555): buttons, the action row, the feedback
 * line, the move squares, the GOAL / HINT tags, and the board's data
 * helpers (link-type groups, the recipe switch, goal / hint / closed marks).
 */
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Text } from '@/components/text';
import { Border, Fonts, Spacing, TierFill, TileInk } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { LinkLabel, type ExploreEdge, type ExploreView, type LinkType } from '@/lib/api';

import type { BoardPuzzle, MoveDelta } from './api';
import { cap, NO_HINT, squaresLabel } from './game';
import type { useLinkGame } from './use-link-game';

export type LinkGame = ReturnType<typeof useLinkGame>;

export interface BoardProps {
  g: LinkGame;
  puzzle: BoardPuzzle;
}

/* ---------------- Buttons ---------------- */

/** The web's `.btn`: ink-bordered, 44pt tall, press feedback. */
export function LinkButton({
  label,
  onPress,
  disabled,
  style,
  primary,
}: {
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  primary?: boolean;
}) {
  return <Button label={label} onPress={onPress} disabled={disabled} style={style} primary={primary} size="sm" />;
}

/** Ink-bordered button: `lg` (56pt) for a card's main action, `md` 48pt, `sm` 44pt. */
export function Button({
  label,
  onPress,
  primary,
  size = 'md',
  disabled,
  style,
}: {
  label: string;
  onPress?: () => void;
  primary?: boolean;
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useTheme();
  const on = primary && !disabled;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.button,
        {
          minHeight: size === 'lg' ? 56 : size === 'md' ? 48 : 44,
          borderColor: disabled ? c.line : c.ink,
          backgroundColor: on ? c.ink : pressed ? c.soft : c.surface,
          boxShadow: on && size === 'lg' && !pressed ? `0 3px 0 ${c.line}` : undefined,
          transform: [{ translateY: pressed ? (size === 'lg' ? 2 : 1) : 0 }],
        },
        style,
      ]}>
      <Text
        numberOfLines={1}
        style={{
          fontFamily: size === 'sm' ? Fonts.medium : Fonts.bold,
          fontSize: size === 'lg' ? 18 : size === 'md' ? 15 : 14,
          color: disabled ? c.muted : on ? c.bg : c.ink,
        }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function TextButton({ label, onPress }: { label: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" hitSlop={8} style={{ minHeight: 44, justifyContent: 'center' }}>
      <Text variant="link">{label}</Text>
    </Pressable>
  );
}

export function Icon({ d, color, size = 22 }: { d: string; color?: string; size?: number }) {
  const c = useTheme();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <Path d={d} stroke={color ?? c.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export const ICONS = {
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  hint: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  help: 'M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7v.5M12 17h.01',
};

export function IconButton({ label, onPress, icon }: { label: string; onPress: () => void; icon: string }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [styles.iconBtn, { borderColor: c.line, backgroundColor: pressed ? c.soft : 'transparent' }]}>
      <Icon d={icon} size={20} />
    </Pressable>
  );
}

/** The bottom of a Link screen: the main actions, in thumb reach above the tab bar. */
export function BottomArea({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = useTheme();
  return (
    <View style={[styles.bottom, { backgroundColor: c.bg, borderTopColor: c.line }, style]}>
      {children}
    </View>
  );
}

/**
 * The in-game action row, in the web's order: Hint, Undo, and the one ending action, "Give up ·
 * show the way" (behind a confirm that says it ends today's Link). 48pt,
 * an icon by each label, so all three fit at 390pt.
 */
export function ActionBar({ g, puzzle }: BoardProps) {
  const c = useTheme();
  const { game } = g;
  const off = game.done || g.busy;
  return (
    <View style={{ flexDirection: 'row', gap: Spacing.two }}>
      <ActionButton label="Hint" icon={ICONS.hint} disabled={off} onPress={() => void g.hint()} />
      <ActionButton label="Undo" icon={ICONS.undo} disabled={off || game.path.length < 2} onPress={() => void g.undo()} />
      <ActionButton
        label={puzzle.free ? 'Show the way' : 'Give up'}
        sub={puzzle.free ? 'ends this game' : 'show the way'}
        a11y={puzzle.free ? 'Show the way. Ends this game' : 'Give up and show the way. Ends today’s Link'}
        icon={ICONS.flag}
        tone={c.bad}
        disabled={off}
        onPress={g.giveUp}
        grow={1.3}
      />
    </View>
  );
}

function ActionButton({
  label,
  sub,
  a11y,
  icon,
  tone,
  disabled,
  onPress,
  grow = 1,
}: {
  label: string;
  sub?: string;
  a11y?: string;
  icon: string;
  tone?: string;
  disabled?: boolean;
  onPress: () => void;
  grow?: number;
}) {
  const c = useTheme();
  const ink = disabled ? c.muted : (tone ?? c.ink);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.action,
        { flex: grow, borderColor: disabled ? c.line : (tone ?? c.ink), backgroundColor: pressed ? c.soft : c.surface },
      ]}>
      <Icon d={icon} color={disabled ? c.line : ink} size={18} />
      <View style={{ alignItems: 'flex-start' }}>
        <Text style={{ fontFamily: Fonts.bold, fontSize: 14, lineHeight: 17, color: ink }}>{label}</Text>
        {sub ? <Text style={{ fontFamily: Fonts.body, fontSize: 11, lineHeight: 13, color: disabled ? c.muted : (tone ?? c.muted) }}>{sub}</Text> : null}
      </View>
    </Pressable>
  );
}

/* ---------------- Feedback ---------------- */

export const DELTA_FILL: Record<MoveDelta, string> = { closer: TierFill.N, same: TierFill.M, further: TierFill.P };
/** The web's words for the squares (How to play, squaresLabel). */
const DELTA_WORD: Record<MoveDelta, string> = { closer: 'Closer.', same: 'Level.', further: 'Further away.' };

/**
 * What just happened, in words, where the thumb and eye already are: the
 * last move's closer / level / further, a hint, or why a move was refused.
 */
export function StatusLine({ g, puzzle }: BoardProps) {
  const c = useTheme();
  const { game } = g;
  const last = game.deltas[game.deltas.length - 1];
  let fill: string | null = null;
  let text: string;
  let color = c.ink;
  let tip = false;
  if (g.errMsg) {
    text = g.errMsg;
    color = c.bad;
  } else if (g.hintMsg) {
    text = g.hintMsg;
    if (game.lastHintCode) {
      color = c.accent;
      fill = 'hint';
    } else color = g.hintMsg === NO_HINT ? c.muted : c.bad;
  } else if (last && game.path.length > 1) {
    fill = DELTA_FILL[last];
    text = DELTA_WORD[last];
  } else {
    // The web's standing tip under its buttons.
    text = `Move one link at a time, upstream or downstream, until you reach ${puzzle.goal.name}. Busy hubs like water and steel, and the elements, are closed.`;
    color = c.muted;
    tip = true;
  }
  return (
    <View style={styles.status} accessibilityLiveRegion="polite">
      {fill === 'hint' ? (
        <Icon d={ICONS.hint} color={c.accent} size={18} />
      ) : fill ? (
        <View style={[styles.sq, { width: 18, height: 18, backgroundColor: fill }]} />
      ) : null}
      <Text
        style={tip ? { flex: 1, fontFamily: Fonts.body, fontSize: 12.5, lineHeight: 16, color } : { flex: 1, fontFamily: Fonts.medium, fontSize: 15, lineHeight: 20, color }}
        numberOfLines={tip ? 3 : 2}
        selectable>
        {text}
      </Text>
      {g.errMsg ? (
        <Pressable onPress={g.dismissErr} accessibilityRole="button" hitSlop={10}>
          <Text style={{ fontFamily: Fonts.medium, fontSize: 14, color: c.bad, textDecorationLine: 'underline' }}>Dismiss</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Green / yellow / red move squares: closer / level / further. */
export function Squares({ deltas, size = 14 }: { deltas: MoveDelta[]; size?: number }) {
  if (!deltas.length) return null;
  return (
    <View accessibilityRole="image" accessibilityLabel={squaresLabel(deltas)} style={styles.squares}>
      {deltas.map((d, i) => (
        <View key={i} style={[styles.sq, { width: size, height: size, backgroundColor: DELTA_FILL[d] }]} />
      ))}
    </View>
  );
}

/* ---------------- The board's data ---------------- */

/** The web's up-side group order (src/lib/rel.ts RORDER). */
const ORDER: LinkType[] = ['e', 'f', 'w', 'n', 's'];
const TIER_ORDER = ['F', 'N', 'M', 'C', 'P', 'S'];

export interface EdgeGroup {
  type: string;
  label: string;
  edges: ExploreEdge[];
}

export function groupEdges(edges: ExploreEdge[], dir: 'up' | 'down'): EdgeGroup[] {
  return ORDER.map((t) => ({
    type: t as string,
    label: LinkLabel[t][dir],
    edges: edges
      .filter((e) => e.type === t)
      .sort((a, b) => TIER_ORDER.indexOf(a.item.tier) - TIER_ORDER.indexOf(b.item.tier) || a.item.name.localeCompare(b.item.name)),
  })).filter((gr) => gr.edges.length > 0);
}

/** The recipe switch: which way of making the current item is shown. */
export function useRecipes(view: ExploreView) {
  const recipes = [...view.recipes].sort((a, b) => a.position - b.position);
  const [recipeId, setRecipeId] = useState<string | null>(recipes[0]?.id ?? null);
  const up = recipes.length <= 1 ? view.up : view.up.filter((e) => e.recipeId === recipeId || e.recipeId === null);
  return { recipes, recipeId, setRecipeId, up, down: view.down };
}

export function RecipeSwitch({ r }: { r: ReturnType<typeof useRecipes> }) {
  const c = useTheme();
  if (r.recipes.length < 2) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} accessibilityRole="tablist" accessibilityLabel={`${r.recipes.length} ways to make it`}>
      {r.recipes.map((rc, i) => {
        const on = rc.id === r.recipeId;
        return (
          <Pressable
            key={rc.id}
            onPress={() => r.setRecipeId(rc.id)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            hitSlop={{ top: 4, bottom: 4 }}
            style={[styles.recipe, { borderColor: c.ink, backgroundColor: on ? c.ink : c.surface }]}>
            <Text style={{ fontFamily: Fonts.medium, fontSize: 13, color: on ? c.bg : c.ink }}>{rc.label ?? `Way ${i + 1}`}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export interface Marks {
  goal: boolean;
  hint: boolean;
  closed: boolean;
}

export function marksFor(g: LinkGame, puzzle: BoardPuzzle, code: string): Marks {
  return {
    goal: code === puzzle.goal.code,
    hint: code === g.game.lastHintCode,
    closed: !!g.board?.closed.has(code),
  };
}

export const a11yName = (name: string, m: Marks) =>
  `${name}${m.goal ? ', the goal' : ''}${m.hint ? ', hinted' : ''}${m.closed ? ', closed in puzzles' : ''}`;

/** A small mono tag: GOAL, HINT, CLOSED. */
export function Tag({ m }: { m: Marks }) {
  const c = useTheme();
  if (!m.goal && !m.hint && !m.closed) return null;
  const [label, bg, fg] = m.goal ? ['GOAL', c.good, c.bg] : m.hint ? ['HINT', c.accent, c.bg] : ['CLOSED', c.soft, c.muted];
  return (
    <View style={{ backgroundColor: bg, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 }}>
      <Text style={{ fontFamily: Fonts.monoMedium, fontSize: 10, lineHeight: 13, color: fg, letterSpacing: 0.6 }}>{label}</Text>
    </View>
  );
}

/** The route so far as names, the current step last and in bold. */
export function RouteText({ steps }: { steps: { code: string; name: string }[] }) {
  const c = useTheme();
  return (
    <Text accessibilityLabel={`Your route: ${steps.map((p) => p.name).join(', ')}`} style={{ fontSize: 14, lineHeight: 20, color: c.muted }}>
      {steps.map((p, i) => (
        <Text key={`${p.code}-${i}`} style={i === steps.length - 1 ? { fontFamily: Fonts.bold, color: c.ink } : undefined}>
          {i > 0 ? ' › ' : ''}
          {cap(p.name)}
        </Text>
      ))}
    </Text>
  );
}

const styles = StyleSheet.create({
  button: {
    borderWidth: Border.width,
    borderRadius: Border.radius,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: Border.width, alignItems: 'center', justifyContent: 'center' },
  bottom: {
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.two,
    gap: Spacing.two,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  action: {
    minHeight: 48,
    borderWidth: Border.width,
    borderRadius: Border.radius,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 6,
  },
  status: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
  squares: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  sq: { borderRadius: 3, borderWidth: 1, borderColor: TileInk },
  recipe: { borderWidth: Border.width, borderRadius: 999, paddingHorizontal: 12, minHeight: 32, justifyContent: 'center' },
});
