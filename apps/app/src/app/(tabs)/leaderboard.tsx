import { Card } from '@/components/card';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';

export default function LeaderboardScreen() {
  return (
    <Screen>
      <Text variant="title">Leaderboard</Text>
      <Card>
        <Text variant="heading">Coming with the games</Text>
        <Text variant="muted">Daily Link and Combine standings land here, by handle only.</Text>
      </Card>
    </Screen>
  );
}
