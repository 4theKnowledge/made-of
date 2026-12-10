import { useEffect, useState, type ReactElement } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View, type RefreshControlProps } from 'react-native';

import { ItemTile } from '@/components/item-tile';
import { SearchField } from '@/components/search-field';
import { Text } from '@/components/text';
import { Border, Fonts, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, type SearchResult } from '@/lib/api';

import { LinkApiError, linkApi, type BoardPuzzle } from './api';
import { cap, failMsg } from './game';
import { LinkButton } from './parts';

/** The web's FreePlayShell messages for a pair the server turns down. */
const ERRORS: Record<string, string> = {
  bad_request: 'Pick a start and a goal.',
  not_found: 'That item isn’t in the live set yet.',
  same_item: 'Pick two different things.',
  closed_hub:
    'Busy hubs like water and steel, and the elements, are closed in puzzles, so you can’t start or finish on one. Pick something else.',
  no_path: 'No path between those on well-established links. Try another pair.',
};

/**
 * Free play's pair picker (the web's FreePlayShell): pick a start and a
 * goal from search, the server checks they link on well-established
 * recipes and returns par (never the path), then the board starts.
 */
export function FreePlayPicker({
  onStart,
  refreshControl,
}: {
  onStart: (puzzle: BoardPuzzle) => void;
  refreshControl?: ReactElement<RefreshControlProps>;
}) {
  const c = useTheme();
  const [start, setStart] = useState<SearchResult | null>(null);
  const [goal, setGoal] = useState<SearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const go = async () => {
    if (!start || !goal || busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await linkApi.freeStart(start.code, goal.code);
      setBusy(false);
      onStart({ date: '', number: 0, par: r.par, start: r.start, goal: r.goal, free: true });
    } catch (e) {
      const err = e instanceof LinkApiError ? e : new LinkApiError(0);
      setError(ERRORS[err.code] ?? failMsg(err.status));
      setBusy(false);
    }
  };

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="never"
      refreshControl={refreshControl}>
      <View style={[styles.panel, { backgroundColor: c.surface, borderColor: c.ink, boxShadow: `0 3px 0 ${c.ink}` }]}>
        <Text variant="heading">Free play</Text>
        <Text variant="muted">
          Pick two things. We’ll check they can be linked by well-established recipes, then set you off.
        </Text>
        <ItemPick label="Start" value={start} onChange={setStart} />
        <ItemPick label="Goal" value={goal} onChange={setGoal} />
        {error ? (
          <Text accessibilityRole="alert" style={{ color: c.bad, fontSize: 14, lineHeight: 20 }}>
            {error}
          </Text>
        ) : null}
        <LinkButton
          label={busy ? 'Checking…' : 'Start puzzle'}
          primary
          disabled={!start || !goal || busy}
          onPress={() => void go()}
        />
      </View>
    </ScrollView>
  );
}

/** One labelled item search: type two letters, tap a result. Typing again clears the pick. */
function ItemPick({
  label,
  value,
  onChange,
}: {
  label: string;
  value: SearchResult | null;
  onChange: (v: SearchResult | null) => void;
}) {
  const c = useTheme();
  const [q, setQ] = useState(value?.name ?? '');
  // Results are kept with the query they answer, so a stale answer never shows.
  const [found, setFound] = useState<{ query: string; results: SearchResult[] } | null>(null);
  const query = value ? '' : q.trim();
  const searching = query.length >= 2;
  const results = searching && found?.query === query ? found.results : [];
  const loading = searching && found?.query !== query;

  useEffect(() => {
    if (!searching) return;
    let live = true;
    const t = setTimeout(() => {
      api.search(query).then(
        (r) => live && setFound({ query, results: r }),
        () => live && setFound({ query, results: [] }),
      );
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, searching]);

  return (
    <View style={{ gap: 6 }}>
      <Text style={[styles.label, { color: c.ink }]}>{label}</Text>
      <SearchField
        value={q}
        placeholder="Find something…"
        accessibilityLabel={`${label}: find something`}
        returnKeyType="done"
        onChangeText={(t) => {
          setQ(t);
          if (value) onChange(null);
        }}
      />
      {value ? (
        <View style={styles.picked} accessibilityLiveRegion="polite">
          <ItemTile name={value.name} tier={value.tier} symbol={value.symbol} kind={value.kind} size="sm" />
          <Text style={{ flex: 1, fontFamily: Fonts.medium }} numberOfLines={1}>
            {cap(value.name)}
          </Text>
        </View>
      ) : results.length > 0 ? (
        <View
          accessibilityRole="list"
          accessibilityLabel={`${label} results`}
          style={[styles.menu, { borderColor: c.ink, backgroundColor: c.surface }]}>
          {results.map((r, i) => (
            <Pressable
              key={r.code}
              onPress={() => {
                onChange(r);
                setQ(r.name);
              }}
              accessibilityRole="button"
              accessibilityLabel={`${label}: ${r.name}`}
              style={({ pressed }) => [
                styles.option,
                i > 0 && { borderTopWidth: 1, borderTopColor: c.line },
                pressed && { backgroundColor: c.soft },
              ]}>
              <ItemTile name={r.name} tier={r.tier} symbol={r.symbol} kind={r.kind} size="sm" />
              <Text style={{ flex: 1 }} numberOfLines={1}>
                {cap(r.name)}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : loading ? (
        <ActivityIndicator color={c.muted} style={{ alignSelf: 'flex-start', padding: 4 }} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: Spacing.four, paddingBottom: Spacing.six },
  panel: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    borderWidth: Border.width,
    borderRadius: Border.radius,
    padding: Spacing.four,
    gap: Spacing.three,
  },
  label: { fontFamily: Fonts.bold, fontSize: 14 },
  picked: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  menu: { borderWidth: Border.width, borderRadius: Border.radius, overflow: 'hidden' },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 12, paddingVertical: 6 },
});
