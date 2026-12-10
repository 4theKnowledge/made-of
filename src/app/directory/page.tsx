import type { Metadata } from "next";
import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { getLiveSnapshot } from "@/graph/live";
import { directoryOf } from "@/graph/directory";
import { IndexList, type IndexEntry } from "./IndexList";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Directory · Made Of",
  description:
    "Every item in Made Of, A to Z. Tap any name to see what it is made of.",
  alternates: { canonical: "/directory" },
};

export default async function DirectoryPage() {
  // One loader with GET /api/items/directory (the app's Directory), so the
  // two can't drift. Live items only; canaries never appear here (they live
  // only in API responses, per the "Only live content is public" hard rule).
  // The page links by slug, so the codes stay out of its payload.
  const entries: IndexEntry[] = directoryOf(await getLiveSnapshot()).items.map(
    ({ slug, name, tier, kind, symbol }) => ({ slug, name, tier, kind, symbol }),
  );

  return (
    <main className="wrap">
      <Header current="directory" />

      <section className="phero" style={{ paddingBottom: 10 }}>
        <h2 style={{ margin: 0 }}>Directory</h2>
        <p className="sub" style={{ margin: "4px 0 0" }}>
          Everything in Made Of, A to Z. {entries.length} items.
        </p>
      </section>

      <IndexList entries={entries} />

      <Footer compactOnMobile />
    </main>
  );
}
