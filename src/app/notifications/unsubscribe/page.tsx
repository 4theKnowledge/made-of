import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { isNotificationChannel, isNotificationKind } from "@/lib/notifications/kinds";
import { verifyUnsubscribe } from "@/lib/notifications/token";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Unsubscribe · Made Of",
  robots: { index: false, follow: false },
};

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const LABELS: Record<string, string> = {
  daily_reminder: "daily reminder emails",
};

/**
 * Landing page for the unsubscribe link in reminder emails (T-0431).
 * Rendering this page changes nothing: the button POSTs to the API, so a
 * mail scanner that opens the link can't unsubscribe anyone.
 */
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const u = one(sp.u);
  const k = one(sp.k);
  const c = one(sp.c);
  const s = one(sp.s);
  const done = one(sp.done) === "1";
  const valid =
    isNotificationKind(k) && isNotificationChannel(c) && verifyUnsubscribe(u, k, c, s);
  const what = LABELS[k] ?? "these emails";
  const action = `/api/notifications/unsubscribe?${new URLSearchParams({ u, k, c, s }).toString()}`;

  return (
    <main className="wrap">
      <Header />
      <div className="pricing">
        <section className="phero">
          <span className="eyebrow">Email settings</span>
          {!valid ? (
            <>
              <h2>That link doesn&rsquo;t work.</h2>
              <p>
                It may have been cut off by your email app. You can turn emails off from{" "}
                <Link href="/account">your account</Link> instead.
              </p>
            </>
          ) : done ? (
            <>
              <h2>You&rsquo;re unsubscribed.</h2>
              <p>
                We won&rsquo;t send you {what} any more. You can turn them back on from{" "}
                <Link href="/account">your account</Link>.
              </p>
            </>
          ) : (
            <>
              <h2>Stop {what}?</h2>
              <p>You can turn them back on any time from your account.</p>
              <form method="post" action={action}>
                <button type="submit" className="btn">
                  Unsubscribe
                </button>
              </form>
            </>
          )}
        </section>
      </div>
      <Footer />
    </main>
  );
}
