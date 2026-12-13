import { notFound } from "next/navigation";
import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { Breadcrumb } from "../../../Breadcrumb";
import { loadBatchView } from "../../data";
import { BatchReview } from "./BatchReview";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One batch of knowledge-base proposals, for review (T-0689). */
export default async function KbBatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = UUID.test(id) ? await loadBatchView(id) : null;
  if (!data) notFound();
  const { batch } = data;
  return (
    <main className="wrap">
      <Header />
      <section className="phero">
        <Breadcrumb
          trail={[{ label: "Admin", href: "/admin" }, { label: "Proposals", href: "/admin/kb" }, { label: batch.title }]}
        />
        <h2>{batch.title}</h2>
        <p>
          {batch.taskId ? <code>{batch.taskId}</code> : null}
          {batch.taskId ? " · " : ""}
          filed by <code>{batch.client}</code> · {new Date(batch.createdAt).toLocaleString()}
        </p>
        {batch.summary && <p>{batch.summary}</p>}
        <p className="small">
          Nothing here is in the knowledge base until you approve it. Approving applies the selection in one go;
          a proposal whose values changed since it was filed comes back as stale for the agent to revise.
          Proposals that change play (class L or C) are approved against their impact report.
        </p>
      </section>
      <BatchReview batch={batch} proposals={data.proposals} sources={data.sources} items={data.items} />
      <Footer />
    </main>
  );
}
