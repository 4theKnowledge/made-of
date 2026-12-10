import { useLocalSearchParams } from 'expo-router';

import { LinkScreen } from '@/screens/link/link-screen';

/** Link, pushed over the tabs with a back button: today's daily, or free play with `?mode=free`. */
export default function LinkRoute() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  return <LinkScreen mode={mode === 'free' ? 'free' : 'daily'} />;
}
