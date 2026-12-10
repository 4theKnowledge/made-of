/**
 * DELETE /api/account (T-0509, T-0510): the player deletes their own
 * account. Framework free (Request in, Response out; the session from the
 * request's own headers) so Next and apps/server serve the same handler
 * (T-0567).
 */

import { getAuth } from "@/lib/auth";
import { deleteAccount } from "@/lib/account-delete";
import { getSessionFor } from "@/lib/request-session";
import { json, text } from "./respond";

export async function DELETE(req: Request): Promise<Response> {
  const session = await getSessionFor(req.headers);
  if (!session) return text("Unauthorized", 401);

  // Deletes the account and everything personal; past scores are kept
  // anonymised (T-0509). See src/lib/account-delete.ts.
  await deleteAccount(session.user.id);

  // Expire this device's session cookies too (T-0510). The session rows are
  // already gone, so other devices fail their next DB session check; this
  // just stops the deleting browser carrying dead cookies around. Better
  // Auth's own sign-out does the clearing, so the names, `__Secure-` prefix
  // and attributes match what it set. Best effort: the account is deleted
  // either way.
  const res = json({ ok: true });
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
