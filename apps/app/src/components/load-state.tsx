import { ActivityIndicator, Pressable, View } from 'react-native';

import { Text } from '@/components/text';
import { apiBase } from '@/lib/api';
import { useTheme } from '@/hooks/use-theme';

/** Spinner while loading; on failure, what went wrong and a retry. */
export function LoadState({ loading, error, retry }: { loading: boolean; error: Error | null; retry: () => void }) {
  const c = useTheme();
  if (loading) return <ActivityIndicator color={c.ink} style={{ padding: 16 }} />;
  if (!error) return null;
  return (
    <View style={{ gap: 6 }}>
      <Text variant="muted">Couldn’t load this. Check your connection and try again.</Text>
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
