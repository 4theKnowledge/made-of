import { notFound, redirect } from "next/navigation";
import { getProposal } from "@/lib/kb-proposals/engine";

export const dynamic = "force-dynamic";

/** A proposal's place in its batch (linked from the audit log, T-0689). */
export default async function KbProposalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = await getProposal(id);
  if (!p) notFound();
  redirect(`/admin/kb/batches/${p.batchId}#p-${p.id}`);
}
