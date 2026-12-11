import type * as Contract from '@made-of/contract';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { z } from 'zod';

import { Card } from '@/components/card';
import { Btn } from '@/components/feedback-sheet';
import { Screen } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { adminGet, adminWrite } from '@/lib/admin';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { openWeb, SITE_URL, siteUrl } from '@/lib/site';
import { toast } from '@/lib/toast';
import { useFetch } from '@/lib/use-fetch';
import { PageHead } from '@/screens/account/page-parts';

import { adminMessage, ChoiceChips, Note, Section, TextField } from './tool-parts';

// The shared share builders, by path until the app depends on @made-of/core (as screens/combine/core.ts does).
import { cardSharePayload } from '../../../../../packages/core/src/combine/share';
import {
  parseShareCard,
  pickShareParams,
  SHARE_PATH,
  shareDescription,
  shareQuery,
  shareTitle,
  type ShareCard,
} from '../../../../../packages/core/src/combine/share-card';
import { sharePresets } from '../../../../../packages/core/src/combine/share-presets';
import { utcDayKey } from '../../../../../packages/core/src/combine/daily-window';
import { itemSharePayload } from '../../../../../packages/core/src/explore/share';
import {
  LINK_SHARE_PATH,
  linkShareDescription,
  linkShareQuery,
  linkShareText,
  linkShareTitle,
  linkShareUrl,
  type LinkShareCard,
} from '../../../../../packages/core/src/link/share-card';

type EmailKind = z.infer<typeof Contract.AdminTestEmailKind>;
type EmailPreview = z.infer<(typeof Contract.AdminEmailPreview)['response']>;
type EmailSent = z.infer<(typeof Contract.AdminEmailSend)['response']>;

/** The web's test email list (src/lib/email/test-emails.ts `TEST_EMAIL_LABELS`). */
const EMAILS: readonly { value: EmailKind; label: string }[] = [
  { value: 'daily_reminder', label: 'Daily reminder' },
  { value: 'sign_in_code', label: 'Sign-in code' },
];

interface Preview {
  title: string;
  description: string;
  /** A site path; drawn from SITE_URL, as a chat app fetches it. */
  image: string | null;
  url: string;
}

/**
 * Share and email previews on the phone (runbook Phase 4b step 4, T-0605):
 * the web's /admin/share and /admin/email. Share text, titles and
 * descriptions come from the same packages/core builders the pages and the
 * games use; preview images load from the site, as a friend's chat app
 * would. Emails come from GET /api/admin/email-test; the app has no web view,
 * so the rendered HTML opens in the web admin.
 */
export function PreviewsScreen() {
  const [tab, setTab] = useState<'share' | 'email'>('share');
  return (
    <Screen>
      <PageHead
        kicker="Admin · Previews"
        title="Share and email previews"
        intro="Every way a player can share something, shown as a friend would see it, and every email the app sends. Previews use the same code as the live pages."
      />
      <Segmented
        label="Previews"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'share', label: 'Shares' },
          { value: 'email', label: 'Emails' },
        ]}
      />
      {tab === 'share' ? <SharePreviews /> : <EmailPreviews />}
    </Screen>
  );
}

function combinePreview(card: ShareCard) {
  const query = shareQuery(card);
  const payload = cardSharePayload(card);
  const preview: Preview = { title: shareTitle(card), description: shareDescription(card), image: `/combine/og?${query}`, url: payload.url };
  return { query, payload, preview };
}

function SharePreviews() {
  const today = utcDayKey();
  const [pasted, setPasted] = useState('');
  const [slug, setSlug] = useState('bread');
  const [day, setDay] = useState(today);
  const rawQ = pasted.trim().replace(/^.*\?/, '');
  const customCard = rawQ ? parseShareCard(pickShareParams(new URLSearchParams(rawQ))) : null;
  const custom = customCard ? combinePreview(customCard) : null;

  // The web's sample Daily link result, through the same share-card code as the game.
  const linkCard: LinkShareCard = {
    day: today,
    number: 42,
    start: 'sheep',
    goal: 'sweater',
    moves: 5,
    par: 4,
    hints: 1,
    squares: ['closer', 'closer', 'same', 'further', 'closer'],
  };
  const linkQuery = linkShareQuery(linkCard);
  const linkPreview: Preview = {
    title: linkShareTitle(linkCard),
    description: linkShareDescription(linkCard),
    image: `/link/og?${linkQuery}`,
    url: linkShareUrl(linkCard),
  };

  return (
    <>
      <Section
        title="Combine results"
        hint={`The Share button on the game-over card. Sends text plus a link to ${SHARE_PATH}, whose preview image is /combine/og.`}>
        {sharePresets(today).map((p) => {
          const { query, payload, preview } = combinePreview(p.card);
          return (
            <ShareRow
              key={p.key}
              label={p.label}
              note={p.note}
              text={`${payload.text}\n${payload.url}`}
              preview={preview}
              open={{ label: 'Open share page', path: `${SHARE_PATH}?${query}` }}
            />
          );
        })}
        <TextField
          label="Paste a share link or query string"
          value={pasted}
          onChangeText={setPasted}
          placeholder="https://madeof.app/combine/s?mo=endless&s=…"
          autoCapitalize="none"
          autoCorrect={false}
          inputMode="url"
        />
        {rawQ && !custom ? <Note>That link doesn’t parse as a result.</Note> : null}
        {custom ? <ShareRow label="Your link" text={`${custom.payload.text}\n${custom.payload.url}`} preview={custom.preview} /> : null}
      </Section>

      <Section title="Combine page" hint="A bare /combine link, e.g. from the menu or a friend’s invite.">
        <LinkPreview p={{ title: '', description: '', image: '/combine/og', url: siteUrl('/combine') }} plain />
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn label="Open page" onPress={() => openWeb('/combine')} />
        </View>
      </Section>

      <Section
        title="Item pages"
        hint="Any /i/[slug] link: Explore, QR codes, the browser’s own share, and the app’s item Share button, which sends the text below.">
        <TextField label="Item slug" value={slug} onChangeText={setSlug} autoCapitalize="none" autoCorrect={false} />
        <ItemPreview slug={slug.trim().toLowerCase()} />
      </Section>

      <Section
        title="Daily link"
        hint={`The Share button on the Link result sheet (sample puzzle). Sends text plus a link to ${LINK_SHARE_PATH}, whose preview image is /link/og.`}>
        <ShareRow
          text={`${linkShareText(linkCard)}\n${linkShareUrl(linkCard)}`}
          preview={linkPreview}
          open={{ label: 'Open share page', path: `${LINK_SHARE_PATH}?${linkQuery}` }}
        />
      </Section>

      <Section title="Daily card image" hint="/combine/daily-card/[day].png: the find list in reminder emails. Future days 404.">
        <TextField
          label="Day"
          value={day}
          onChangeText={setDay}
          placeholder="YYYY-MM-DD"
          autoCapitalize="none"
          autoCorrect={false}
          inputMode="numeric"
        />
        {/^\d{4}-\d{2}-\d{2}$/.test(day) ? (
          <PreviewImage path={`/combine/daily-card/${day}.png`} ratio={1} label={`Daily card for ${day}`} />
        ) : (
          <Note>Enter a day as YYYY-MM-DD.</Note>
        )}
      </Section>
      <Note>Images load from {SITE_URL.replace(/^https?:\/\//, '')}, the site players share.</Note>
    </>
  );
}

/** The item page's link preview, from its public neighbourhood (live items only, as the page). */
function ItemPreview({ slug }: { slug: string }) {
  const [settled, setSettled] = useState(slug);
  useEffect(() => {
    const t = setTimeout(() => setSettled(slug), 400);
    return () => clearTimeout(t);
  }, [slug]);
  const f = useFetch(async () => {
    if (!settled) return null;
    const hit = (await api.search(settled)).find((r) => r.slug === settled);
    if (!hit) return null;
    return (await api.view(hit.code)).item;
  }, [settled]);
  if (!settled) return null;
  if (f.loading) return <Note>Loading…</Note>;
  const item = f.data;
  if (!item) return <Note>No live item with that slug: the page is a 404.</Note>;
  const share = itemSharePayload({ name: item.name, slug: item.slug });
  return (
    <ShareRow
      text={`${share.text}\n${share.url}`}
      preview={{
        title: `${item.name} · Made Of`,
        description: item.fact ? item.fact : `What ${item.name} is made of, traced back to the big bang.`,
        image: `/i/${item.slug}/opengraph-image`,
        url: share.url,
      }}
      open={{ label: 'Open item page', path: `/i/${item.slug}` }}
    />
  );
}

/** One way to share: the label, its note, the text that's sent, then the link preview. */
function ShareRow({
  label,
  note,
  text,
  preview,
  open,
}: {
  label?: string;
  note?: string;
  text: string;
  preview: Preview;
  open?: { label: string; path: string };
}) {
  const c = useTheme();
  return (
    <View style={[styles.row, { borderTopColor: c.line }]}>
      {label ? <Text style={{ fontFamily: Fonts.bold, fontSize: 15 }}>{label}</Text> : null}
      {note ? <Note>{note}</Note> : null}
      <SharedText text={text} />
      <LinkPreview p={preview} />
      {open ? (
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn label={open.label} onPress={() => openWeb(open.path)} />
        </View>
      ) : null}
    </View>
  );
}

/** The text that's copied or sent, as the web's `.shtext`. */
function SharedText({ text }: { text: string }) {
  const c = useTheme();
  return (
    <View style={[styles.text, { borderColor: c.line, backgroundColor: c.bg }]}>
      <Text selectable style={{ fontFamily: Fonts.mono, fontSize: 12, lineHeight: 17 }}>
        {text}
      </Text>
    </View>
  );
}

/** A chat app's link card, as the web's `.shprev`: image, host, title, description. */
function LinkPreview({ p, plain }: { p: Preview; plain?: boolean }) {
  const c = useTheme();
  let host = p.url;
  try {
    host = new URL(p.url).host;
  } catch {
    /* relative */
  }
  return (
    <View style={[styles.card, { borderColor: c.line, backgroundColor: c.surface }]}>
      {p.image ? (
        <PreviewImage path={p.image} ratio={1200 / 630} label="Link preview image" bare />
      ) : (
        <View style={[styles.noImg, { backgroundColor: c.soft }]}>
          <Note>No og:image: the preview shows text only</Note>
        </View>
      )}
      <View style={styles.cardBody}>
        <Text variant="mono" style={{ fontSize: 11 }}>
          {host}
        </Text>
        {!plain && (
          <>
            <Text style={{ fontFamily: Fonts.bold, fontSize: 14, lineHeight: 18 }}>{p.title || '(no title)'}</Text>
            <Text variant="muted" style={{ fontSize: 13, lineHeight: 18 }}>
              {p.description || '(no description)'}
            </Text>
          </>
        )}
      </View>
    </View>
  );
}

function PreviewImage({ path, ratio, label, bare }: { path: string; ratio: number; label: string; bare?: boolean }) {
  const c = useTheme();
  // Keyed by path, so a new path tries again.
  const [failedPath, setFailedPath] = useState<string | null>(null);
  return failedPath === path ? (
    <View style={[styles.noImg, { backgroundColor: c.soft, aspectRatio: ratio }]}>
      <Note>Couldn’t load the image.</Note>
    </View>
  ) : (
    <Image
      source={{ uri: siteUrl(path) }}
      // Previews change with the code behind them: always fetch fresh.
      cachePolicy="none"
      contentFit="contain"
      accessibilityLabel={label}
      onError={() => setFailedPath(path)}
      style={[{ width: '100%', aspectRatio: ratio, backgroundColor: c.soft }, !bare && { borderWidth: Border.width, borderColor: c.line, borderRadius: 3 }]}
    />
  );
}

function EmailPreviews() {
  const c = useTheme();
  const own = useSession().user?.email ?? '';
  const [kind, setKind] = useState<EmailKind>('daily_reminder');
  const [to, setTo] = useState(own);
  const [busy, setBusy] = useState(false);
  const f = useFetch(() => adminGet<EmailPreview>(`/api/admin/email-test?kind=${encodeURIComponent(kind)}`), [kind]);

  async function send() {
    setBusy(true);
    try {
      const r = await adminWrite<EmailSent>('POST', '/api/admin/email-test', { kind, to: to.trim() });
      toast.show(
        r.status === 'logged'
          ? 'No RESEND_API_KEY here, so the email was written to the server log instead of sent.'
          : `Sent to ${to.trim()}.`,
      );
    } catch (e) {
      toast.error(adminMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Note>
        Preview any email the app sends, or send a test copy to an address. Test copies use the real template with “[Test]” in the subject.
        Their links can’t unsubscribe or sign anyone in.
      </Note>
      <Card style={{ gap: Spacing.three }}>
        <ChoiceChips label="Email" options={EMAILS} value={kind} onChange={setKind} />
        <TextField
          label="Send a test to"
          value={to}
          onChangeText={setTo}
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn label={busy ? 'Sending…' : 'Send test'} onPress={send} disabled={busy || !to.trim() || !!f.error} />
        </View>
      </Card>
      {f.error ? (
        <Note tone={c.warn}>Can’t build this email right now: {adminMessage(f.error)}</Note>
      ) : !f.data ? (
        <Note>Loading preview…</Note>
      ) : (
        <Card style={{ gap: Spacing.three }}>
          <Text style={{ fontSize: 14, lineHeight: 19 }}>
            <Text variant="muted" style={{ fontSize: 14 }}>
              Subject:{' '}
            </Text>
            <Text style={{ fontFamily: Fonts.bold, fontSize: 14 }}>{f.data.subject}</Text>
          </Text>
          <Note>Plain text below. The app can’t draw the HTML version; it opens in the web admin.</Note>
          <View style={{ alignSelf: 'flex-start' }}>
            <Btn label="See the HTML on the web" onPress={() => openWeb('/admin/email')} />
          </View>
          <SharedText text={f.data.text} />
        </Card>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: { gap: 8, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  text: { borderWidth: 1, borderRadius: 3, padding: 10 },
  card: { borderWidth: Border.width, borderRadius: 6, overflow: 'hidden' },
  cardBody: { padding: 10, gap: 3 },
  noImg: { width: '100%', aspectRatio: 1200 / 630, alignItems: 'center', justifyContent: 'center', padding: 12 },
});
