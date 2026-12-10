import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { deleteAccount } from "@/lib/account-delete";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function DELETE() {
  const session = await getSession();
  if (!session) return new NextResponse("Unauthorized", { status: 401 });

  // Deletes the account and everything personal; past scores are kept
  // anonymised (T-0509). See src/lib/account-delete.ts.
  await deleteAccount(session.user.id);

  return NextResponse.json({ ok: true });
}
