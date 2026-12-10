import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { Breadcrumb } from "../Breadcrumb";
import { parseShareCard, pickShareParams, shareQuery, SHARE_PATH, type ShareCard } from "@made-of/core/combine/share-card";
import { cardSharePayload } from "@made-of/core/combine/share";
import {
  type LinkShareCard,
  LINK_SHARE_PATH,
  linkShareQuery,
  linkShareText,
  linkShareUrl,
} from "@made-of/core/link/share-card";
import { generateMetadata as linkShareMetadata } from "@/app/link/s/page";
import { utcDayKey } from "@made-of/core/combine/daily-window";
import { generateMetadata as combineShareMetadata } from "@/app/combine/s/page";
import { generateMetadata as itemMetadata } from "@/app/i/[slug]/page";
import { metadata as combineMetadata } from "@/app/combine/page";
import { itemSharePayload } from "@made-of/core/explore/share";
import { getLiveSnapshot } from "@/graph/live";
import { sharePresets } from "./presets";

/**
 * Share previewer (T-0484). Every way the app gets shared, rendered the
 * way a friend sees it: the text that's copied or sent, the link, and the
 * link preview (og:title / og:description / og:image) built by the same
 * metadata functions the real pages use.
 *
 * Adding a share mechanism? Add it here too (docs/10_12_2026-WAYS-OF-WORKING.md).
 */

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

interface Preview {
  title: string;
  description: string;
  image: string | null;
  url: string;
}

function ogImage(m: Metadata): string | null {
  const imgs = m.openGraph?.images;
  const first = Array.isArray(imgs) ? imgs[0] : imgs;
  if (!first) return null;
  if (typeof first === "string") return first;
  if (first instanceof URL) return first.toString();
  return String((first as { url: string | URL }).url);
}

function fromMetadata(m: Metadata, url: string, imageFallback: string | null = null): Preview {
  const og = m.openGraph ?? {};
  const str = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" && "absolute" in v ? String((v as { absolute: string }).absolute) : "");
  return {
    title: str(og.title) || str(m.title) || "",
    description: str(og.description) || str(m.description) || "",
    image: ogImage(m) ?? imageFallback,
    url,
  };
}

function LinkPreview({ p }: { p: Preview }) {
  let host = p.url;
  try {
    host = new URL(p.url).host;
  } catch {
    /* relative */
  }
  return (
    <div className="shprev">
      {p.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.image} alt="" width={1200} height={630} />
      ) : (
        <div className="shprev-noimg">No og:image: the preview shows text only</div>
      )}
      <div className="shprev-body">
        <span>{host}</span>
        <strong>{p.title || "(no title)"}</strong>
        <p>{p.description || "(no description)"}</p>
      </div>
    </div>
  );
}

function SharedText({ text }: { text: string }) {
  return <pre className="shtext">{text}</pre>;
}

async function combineCard(card: ShareCard) {
  const query = shareQuery(card);
  const payload = cardSharePayload(card);
  const meta = await combineShareMetadata({ searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(query))) });
  return { query, payload, preview: fromMetadata(meta, payload.url) };
}

export default async function AdminSharePage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const today = utcDayKey();
  const slug = one(sp.slug) || "bread";
  const day = /^\d{4}-\d{2}-\d{2}$/.test(one(sp.day)) ? one(sp.day) : today;
  const rawQ = one(sp.q).replace(/^.*\?/, "");
  const customCard = rawQ ? parseShareCard(pickShareParams(new URLSearchParams(rawQ))) : null;

  const presets = await Promise.all(
    sharePresets(today).map(async (p) => ({ ...p, ...(await combineCard(p.card)) })),
  );
  const custom = customCard ? await combineCard(customCard) : null;
  const item = await itemMetadata({ params: Promise.resolve({ slug }) });
  const itemPreview = fromMetadata(item, `https://madeof.app/i/${slug}`, `/i/${slug}/opengraph-image`);
  // The app's item Share button (T-0590), through the same builder.
  const itemNode = (await getLiveSnapshot()).snapshot.bySlug.get(slug);
  const itemShare = itemNode ? itemSharePayload({ name: itemNode.name, slug: itemNode.slug }) : null;
  const combinePreview = fromMetadata(combineMetadata, "https://madeof.app/combine");
  // Sample Daily link result, through the same share-card code as the game.
  const linkCard: LinkShareCard = {
    day: today,
    number: 42,
    start: "sheep",
    goal: "sweater",
    moves: 5,
    par: 4,
    hints: 1,
    squares: ["closer", "closer", "same", "further", "closer"],
  };
  const linkQuery = linkShareQuery(linkCard);
  const linkText = `${linkShareText(linkCard)}\n${linkShareUrl(linkCard)}`;
  const linkPreview = fromMetadata(
    await linkShareMetadata({ searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(linkQuery))) }),
    linkShareUrl(linkCard),
  );

  return (
    <main className="wrap">
      <Header />
      <section className="phero">
        <Breadcrumb trail={[{ label: "Admin", href: "/admin" }, { label: "Share previews" }]} />
        <h2>Share previews</h2>
        <p>
          Every way a player can share something, shown as a friend would see it: the text that gets
          copied or sent, and the link preview chat apps build from the page&apos;s metadata. Previews
          use the same code as the live pages.
        </p>
      </section>

      <section className="feat shsec">
        <h3>Combine results</h3>
        <p className="shnote">
          The Share button on the game-over card. Sends text plus a link to <code>{SHARE_PATH}</code>, whose
          preview image is <code>/combine/og</code>.
        </p>
        {presets.map((p) => (
          <article key={p.key} className="shrow">
            <div className="shmeta">
              <h4>{p.label}</h4>
              <p>{p.note}</p>
              <SharedText text={`${p.payload.text}\n${p.payload.url}`} />
              <Link className="btn" href={`${SHARE_PATH}?${p.query}`} target="_blank">
                Open share page
              </Link>
            </div>
            <LinkPreview p={p.preview} />
          </article>
        ))}

        <form className="shform" method="get">
          <label>
            Paste a share link or query string
            <input name="q" defaultValue={one(sp.q)} placeholder="https://madeof.app/combine/s?mo=endless&s=…" />
          </label>
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="day" value={day} />
          <button className="btn" type="submit">Preview</button>
        </form>
        {rawQ && !custom ? <p className="shnote">That link doesn&apos;t parse as a result.</p> : null}
        {custom ? (
          <article className="shrow">
            <div className="shmeta">
              <h4>Your link</h4>
              <SharedText text={`${custom.payload.text}\n${custom.payload.url}`} />
            </div>
            <LinkPreview p={custom.preview} />
          </article>
        ) : null}
      </section>

      <section className="feat shsec">
        <h3>Combine page</h3>
        <p className="shnote">A bare <code>/combine</code> link, e.g. from the menu or a friend&apos;s invite.</p>
        <article className="shrow">
          <div className="shmeta" />
          <LinkPreview p={combinePreview} />
        </article>
      </section>

      <section className="feat shsec">
        <h3>Item pages</h3>
        <p className="shnote">
          Any <code>/i/[slug]</code> link: Explore, QR codes, the browser&apos;s own share, and the app&apos;s item Share
          button, which sends the text below.
        </p>
        <form className="shform" method="get">
          <label>
            Item slug
            <input name="slug" defaultValue={slug} />
          </label>
          <input type="hidden" name="q" value={one(sp.q)} />
          <input type="hidden" name="day" value={day} />
          <button className="btn" type="submit">Preview</button>
        </form>
        <article className="shrow">
          <div className="shmeta">
            {itemShare ? <SharedText text={`${itemShare.text}\n${itemShare.url}`} /> : null}
            <Link className="btn" href={`/i/${slug}`} target="_blank">
              Open item page
            </Link>
          </div>
          <LinkPreview p={itemPreview} />
        </article>
      </section>

      <section className="feat shsec">
        <h3>Daily link</h3>
        <p className="shnote">
          The Share button on the Link result sheet (sample puzzle). Sends text plus a link to{" "}
          <code>{LINK_SHARE_PATH}</code>, whose preview image is <code>/link/og</code>.
        </p>
        <article className="shrow">
          <div className="shmeta">
            <SharedText text={linkText} />
            <Link className="btn" href={`${LINK_SHARE_PATH}?${linkQuery}`} target="_blank">
              Open share page
            </Link>
          </div>
          <LinkPreview p={linkPreview} />
        </article>
      </section>

      <section className="feat shsec">
        <h3>Daily card image</h3>
        <p className="shnote">
          <code>/combine/daily-card/[day].png</code>: the find list in reminder emails. Future days 404.
        </p>
        <form className="shform" method="get">
          <label>
            Day
            <input name="day" type="date" defaultValue={day} />
          </label>
          <input type="hidden" name="q" value={one(sp.q)} />
          <input type="hidden" name="slug" value={slug} />
          <button className="btn" type="submit">Preview</button>
        </form>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="shcard" src={`/combine/daily-card/${day}.png`} alt={`Daily card for ${day}`} />
      </section>

      <Footer />
    </main>
  );
}
