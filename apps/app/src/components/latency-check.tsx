import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { apiBase } from '@/lib/api';

/**
 * Spike (T-0528): how long a round trip takes from this phone. A
 * server-authoritative Combine pays one per move, so this is the network
 * half of the budget. Sequential requests on one connection, like moves.
 */
const LIVE = 'https://madeof.app/api/health';
const RUNS = 20;

interface Result {
  label: string;
  first: number;
  p50: number;
  p95: number;
  min: number;
  max: number;
  failed: number;
}

async function measure(label: string, url: string): Promise<Result> {
  const times: number[] = [];
  let failed = 0;
  for (let i = 0; i < RUNS; i++) {
    const t0 = performance.now();
    try {
      const res = await fetch(`${url}?t=${Date.now()}-${i}`, { cache: 'no-store' });
      await res.text();
      if (!res.ok) failed++;
      else times.push(performance.now() - t0);
    } catch {
      failed++;
    }
  }
  const [first = NaN, ...rest] = times;
  const warm = [...rest].sort((a, b) => a - b);
  const at = (q: number) => warm[Math.min(warm.length - 1, Math.floor(q * warm.length))] ?? NaN;
  return { label, first, p50: at(0.5), p95: at(0.95), min: warm[0] ?? NaN, max: warm[warm.length - 1] ?? NaN, failed };
}

const ms = (n: number) => (Number.isFinite(n) ? `${Math.round(n)} ms` : '—');

export function LatencyCheck() {
  const c = useTheme();
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[]>([]);

  async function run() {
    setBusy(true);
    setResults([]);
    const out = [await measure('Live server', LIVE)];
    setResults([...out]);
    const dev = apiBase();
    if (dev) out.push(await measure('Dev server', `${dev}/api/health`));
    setResults(out);
    setBusy(false);
  }

  return (
    <Card>
      <Text variant="kicker">Round-trip check</Text>
      <Text variant="muted">
        Times {RUNS} requests in a row to the server, like moves in a game. Try it on Wi-Fi and on mobile data.
      </Text>
      <Pressable
        onPress={run}
        disabled={busy}
        accessibilityRole="button"
        style={[styles.button, { borderColor: c.ink, backgroundColor: c.ink, opacity: busy ? 0.6 : 1 }]}>
        {busy ? <ActivityIndicator color={c.bg} /> : <Text style={{ fontFamily: Fonts.medium, color: c.bg }}>Run check</Text>}
      </Pressable>
      {results.map((r) => (
        <View key={r.label} style={styles.result}>
          <Text variant="heading">{r.label}</Text>
          <Text variant="mono">typical {ms(r.p50)} · slow (p95) {ms(r.p95)}</Text>
          <Text variant="mono">
            first {ms(r.first)} · fastest {ms(r.min)} · slowest {ms(r.max)}
            {r.failed ? ` · ${r.failed} failed` : ''}
          </Text>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  button: {
    borderWidth: Border.width,
    borderRadius: Border.radius,
    minHeight: 44,
    paddingHorizontal: Spacing.four,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  result: { gap: Spacing.one, paddingTop: Spacing.two },
});
