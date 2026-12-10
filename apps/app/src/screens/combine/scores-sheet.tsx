import { View } from 'react-native';

import { LoadState } from '@/components/load-state';
import { Text } from '@/components/text';
import { type Palette } from '@/constants/theme';
import { api } from '@/lib/api';
import { deviceStore } from '@/lib/device-store';
import { useFetch } from '@/lib/use-fetch';
import { Bests, RunList } from '@/screens/account/run-history-screen';

import { bestKey } from './format';
import { Sheet } from './sheets';

/**
 * D24 (trial): ⋮ More → "Your scores". Signed in: the Run history page's
 * personal bests and recent runs (GET /api/account/combine, no new
 * endpoint). Signed out: this device's bests for the current theme, and a
 * note that signing in keeps them.
 */
export function ScoresSheet({
  open,
  onClose,
  colors: c,
  signedIn,
  theme,
  themeName,
  season,
}: {
  open: boolean;
  onClose: () => void;
  colors: Palette;
  signedIn: boolean;
  theme: string;
  themeName: string;
  /** The score season the device bests are kept under (0: unknown yet). */
  season: number;
}) {
  const f = useFetch(() => (open && signedIn ? api.accountRunHistory() : Promise.resolve(null)), [open, signedIn]);
  const local = (mode: 'endless' | 'fast') => (season ? Number(deviceStore.get(bestKey(theme, mode, season)) ?? 0) || 0 : 0);
  return (
    <Sheet open={open} onClose={onClose} colors={c} label="Your scores" snapPoints={signedIn ? ['half', 'full'] : undefined}>
      <Text variant="kicker">Your scores</Text>
      {signedIn ? (
        !f.data ? (
          <LoadState loading={f.loading} error={f.error} retry={f.retry} />
        ) : f.data.runs.length === 0 ? (
          <Text variant="muted">No finished runs yet. Your best scores land here.</Text>
        ) : (
          <View style={{ gap: 12 }}>
            <Bests bests={f.data.bests} />
            <RunList runs={f.data.runs} themes={f.data.themes} />
          </View>
        )
      ) : (
        <View style={{ gap: 6 }}>
          <Text>
            Best · {themeName}: <Text style={{ fontWeight: '700' }}>{local('endless').toLocaleString('en')}</Text>
          </Text>
          <Text>
            Best · {themeName} · Fast: <Text style={{ fontWeight: '700' }}>{local('fast').toLocaleString('en')}</Text>
          </Text>
          <Text variant="muted" style={{ marginTop: 4 }}>
            Sign in to keep your scores.
          </Text>
        </View>
      )}
    </Sheet>
  );
}
