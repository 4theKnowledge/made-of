import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { deleteAccount } from "@/lib/account-delete";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function DELETE(req: Request) {
  const session = await getSession();
  if (!session) return new NextResponse("Unauthorized", { status: 401 });

  // Deletes the account and everything personal; past scores are kept
  // anonymised (T-0509). See src/lib/account-delete.ts.
  await deleteAccount(session.user.id);

  // Expire this device's session cookies too (T-0510). The session rows are
  // already gone, so other devices fail their next DB session check; this
  // just stops the deleting browser carrying dead cookies around. Better
  // Auth's own sign-out does the clearing, so the names, `__Secure-` prefix
  // and attributes match what it set. Best effort: the account is deleted
  // either way.
  const res = NextResponse.json({ ok: true });
  try {
    const { headers } = await getAuth().api.signOut({
      headers: req.headers,
      returnHeaders: true,
    });
    for (const cookie of headers.getSetCookie()) {
      res.headers.append("set-cookie", cookie);
    }
  } catch (err) {
    console.error("[account] clearing session cookies failed:", err);
  }
  return res;
}
