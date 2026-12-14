import Link from "next/link";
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
        {batch.closedAt && (
          <p>
            <strong>Closed</strong> by its author on {new Date(batch.closedAt).toLocaleDateString()}: it takes no more proposals.
          </p>
        )}
        {data.dependencies.length > 0 && (
          // U2 (T-0773): it names new items or sources from these batches.
          <p>
            Depends on{" "}
            {data.dependencies.map((d, i) => (
              <span key={d.id}>
                {i ? ", " : ""}
                <Link href={`/admin/kb/batches/${d.id}`}>{d.title}</Link>
                {d.pending ? ` (${d.pending} still to decide)` : " (decided)"}
              </span>
            ))}
            .{data.dependencies.some((d) => d.pending) ? " Decide those first: approval waits for them." : ""}
          </p>
        )}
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
