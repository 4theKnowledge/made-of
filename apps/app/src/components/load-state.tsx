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
      <Text variant="muted">Couldn&apos;t reach Made Of ({error.message}).</Text>
      <Text variant="mono">API: {apiBase() || 'same origin'}</Text>
      <Pressable onPress={retry} accessibilityRole="button">
        <Text variant="link">Try again</Text>
      </Pressable>
    </View>
  );
}
