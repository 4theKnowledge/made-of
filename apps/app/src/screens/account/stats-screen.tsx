import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useFetch } from '@/lib/use-fetch';
import { PageHead, SignedOutNote } from '@/screens/account/page-parts';
import { StatsPanel } from '@/screens/account/stats-panel';

/** Account → Stats (T-0705): the stats on their own page, so Account stays short. */
export function StatsScreen() {
  const user = useSession().user;
  const f = useFetch(() => (user ? api.accountStats() : Promise.resolve(null)), [user?.id ?? null]);
  return (
    <Screen onRefresh={user ? f.retry : undefined} refreshing={f.refreshing}>
      <PageHead kicker="Account · Stats" title="Your stats" intro="Your bests, your collection and your Link streak, across every game." />
      {!user ? <SignedOutNote what="your stats" /> : f.data ? <StatsPanel stats={f.data} /> : <LoadState loading={f.loading} error={f.error} retry={f.retry} />}
    </Screen>
  );
}
