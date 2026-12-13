import { router, type Href } from 'expo-router';

import { ActionGroup, ActionRow } from '@/components/action-row';
import { Card } from '@/components/card';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { useIsAdmin } from '@/lib/admin';
import { PageHead } from '@/screens/account/page-parts';

/** The phone admin screens (runbook Phase 4b step 4), in the runbook's order, then the audit log. */
const TOOLS: { label: string; detail: string; href: string }[] = [
  { label: 'Review queue', detail: 'Draft and review items, moved to live.', href: '/admin/review' },
  { label: 'Feedback', detail: 'Suggestions and reports from players.', href: '/admin/feedback' },
  { label: 'KB proposals', detail: 'Changes agents propose to the knowledge base: approve or reject.', href: '/admin/kb' },
  { label: 'Banners', detail: 'The site banner: write, schedule, publish.', href: '/admin/banners' },
  { label: 'Combine daily', detail: 'The daily schedule: fill, reroll and regenerate days.', href: '/admin/daily' },
  { label: 'Items', detail: 'Quick edits to an item.', href: '/admin/items' },
  { label: 'Share and email previews', detail: 'Share cards, link previews and emails as players see them.', href: '/admin/previews' },
  { label: 'Audit log', detail: 'Every admin change: who, what and when.', href: '/admin/audit' },
];

/**
 * The admin hub (D16, T-0603), opened from the Admin row on Account. Admins
 * only: the server refuses everyone else on every admin route, so this only
 * hides what it already blocks. The dense editors (tree, bulk edit, themes)
 * stay on the website until Phase 7.
 */
export function AdminHubScreen() {
  const isAdmin = useIsAdmin();
  return (
    <Screen>
      <PageHead
        kicker="Account"
        title="Admin"
        intro="Staff tools. Each change asks for Face ID or your passcode first (once every few minutes) and goes in the audit log."
      />
      {isAdmin ? (
        <ActionGroup>
          {TOOLS.map((t, i) => (
            <ActionRow key={t.href} first={i === 0} label={t.label} detail={t.detail} onPress={() => router.push(t.href as Href)} />
          ))}
        </ActionGroup>
      ) : (
        <Card>
          <Text variant="muted">Admins only.</Text>
        </Card>
      )}
    </Screen>
  );
}
