import { useLocalSearchParams } from 'expo-router';

import { KbProposalScreen } from '@/screens/admin/kb-proposal-screen';

/** One KB proposal, pushed from its batch (T-0759). Admins only; the server is the gate. */
export default function AdminKbProposalPage() {
  const { id, pid } = useLocalSearchParams<{ id: string; pid: string }>();
  // The screen sets its own title (the proposal's number).
  return <KbProposalScreen batchId={String(id)} id={String(pid)} />;
}
