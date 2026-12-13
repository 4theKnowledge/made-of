import { ActivityIndicator, Pressable, View } from 'react-native';

import { Text } from '@/components/text';
import { apiBase } from '@/lib/api';
import { useTheme } from '@/hooks/use-theme';
import { failText } from '../../../../packages/core/src/fail-reason';

/** Spinner while loading; on failure, what went wrong and a retry. */
export function LoadState({ loading, error, retry }: { loading: boolean; error: Error | null; retry: () => void }) {
  const c = useTheme();
  if (loading) return <ActivityIndicator color={c.ink} style={{ padding: 16 }} />;
  if (!error) return null;
  return (
    <View style={{ gap: 6 }}>
      {/* Why it failed (T-0715): offline, signed out, busy or the server. */}
      <Text variant="muted">{failText(error, { lead: 'Couldn’t load this.' })}</Text>
      {/* The details help in development; players get the plain line. */}
      {__DEV__ && (
        <Text variant="mono">
          {error.message} · API {apiBase() || 'same origin'}
        </Text>
      )}
      <Pressable onPress={retry} accessibilityRole="button">
        <Text variant="link">Try again</Text>
      </Pressable>
    </View>
  );
}
