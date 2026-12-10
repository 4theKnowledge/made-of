import Constants from 'expo-constants';

import { Card } from '@/components/card';
import { LatencyCheck } from '@/components/latency-check';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { apiBase } from '@/lib/api';

export default function AccountScreen() {
  return (
    <Screen>
      <Text variant="title">Account</Text>
      <Card>
        <Text variant="heading">Play first, sign in when it helps</Text>
        <Text variant="muted">
          Sign-in arrives with mobile auth (runbook Phase 3). Until then the app is a preview: browse freely,
          nothing is saved.
        </Text>
      </Card>
      <Card>
        <Text variant="kicker">This build</Text>
        <Text variant="mono">App {Constants.expoConfig?.version ?? '?'}</Text>
        <Text variant="mono">API {apiBase() || 'same origin (web proxy)'}</Text>
      </Card>
      <LatencyCheck />
    </Screen>
  );
}
