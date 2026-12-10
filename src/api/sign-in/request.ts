/**
 * POST /api/sign-in/request: the invite-gated magic-link request.
 * Framework free (the guest cookie from the request's own headers), so
 * Next and apps/server serve the same handler (T-0567). Whichever process
 * serves this must also serve /api/auth/*: the invite and guest-merge
 * stashes below are in memory, drained by the user-create hook when the
 * link is verified.
 */

import { isAPIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { json } from "@/api/respond";
import { getDb, schema } from "@/db/client";
import { readAnonIdFrom } from "@/lib/anon-cookie";
import {
  getAuth,
  invitesRequired,
  stashPendingAnonMerge,
  stashPendingInvite,
} from "@/lib/auth";
import { checkInvite, normalizeCode } from "@/lib/invites";
import { safeNext } from "@/lib/safe-next";

// Same email rule Better Auth's magic-link endpoint applies (`z.email()`),
// checked here first so a malformed or non-string email is a 400 whatever
// INVITES_REQUIRED says (T-0536, T-0511), and never reaches the DB lookup.
const Body = z.object({
  email: z.unknown().optional(),
  invite: z.string().optional(),
  callbackURL: z.string().optional(),
});
const Email = z.string().trim().toLowerCase().pipe(z.email());

/**
 * Soft-launch sign-in gate. New emails must present a valid invite code
 * when INVITES_REQUIRED=1. Returning users (anyone already in `authUser`)
 * bypass the check so a rotation of codes doesn't lock them out.
 *
 * On success we stash (email → code) in memory and ask Better Auth to
 * send the magic link. The code is actually redeemed in the user-create
 * hook after the user clicks the link, so a magic link that's never used
 * doesn't burn a seat.
 */
export async function POST(req: Request): Promise<Response> {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: "Invalid request." }, 400);
  }
  const body = parsed.data;
  if (typeof body.email !== "string" || !body.email.trim()) {
    return json({ error: "email required" }, 400);
  }
  const emailResult = Email.safeParse(body.email);
  if (!emailResult.success) {
    return json({ error: "Enter a valid email address." }, 400);
  }
  const email = emailResult.data;
  const callbackURL = safeNext(body.callbackURL);

  const db = getDb();
  const [existing] = await db
    .select({ id: schema.authUser.id })
    .from(schema.authUser)
    .where(eq(schema.authUser.email, email))
    .limit(1);
  const isNewUser = !existing;

  if (isNewUser && invitesRequired()) {
    const invite = body.invite ? normalizeCode(body.invite) : "";
    if (!invite) {
      return json({ error: "An invite code is required to sign up." }, 400);
    }
    const check = await checkInvite(invite, "invite");
    if (!check.ok) {
      const msg =
        check.reason === "expired"
          ? "That invite code has expired."
          : check.reason === "spent"
            ? "That invite code has already been used."
            : "That invite code isn't valid.";
      return json({ error: msg }, 400);
    }
    stashPendingInvite(email, invite);
  } else if (isNewUser && body.invite) {
    // Gate is open, but the player arrived with a code (e.g. a printed QR
    // card, T-0449). Redeem it if valid so the admin can see uptake per
    // code; an invalid code is ignored rather than blocking sign-up.
    const invite = normalizeCode(body.invite);
    if (invite && (await checkInvite(invite, "invite")).ok) {
      stashPendingInvite(email, invite);
    }
  }

  // If the requester has an anon cookie, stash the mapping so the
  // user-create hook can carry mid-run Combine state across to the new
  // user id. Only matters for brand-new users; the hook is a no-op for
  // returning users (user-create doesn't fire on repeat sign-in).
  if (isNewUser) {
    const anonId = readAnonIdFrom(req.headers);
    if (anonId) stashPendingAnonMerge(email, anonId);
  }

  const auth = getAuth();
  try {
    await auth.api.signInMagicLink({
      body: { email, callbackURL },
      headers: req.headers,
    });
  } catch (err) {
    // Better Auth rejects bad input with an APIError carrying a 4xx status
    // (e.g. its own email validation, or its rate limit): pass that through.
    // Anything else (the mailer failing) is ours, so a 500 with a generic
    // message; the cause goes to the log, not the player.
    if (isAPIError(err) && err.statusCode >= 400 && err.statusCode < 500) {
      return json({ error: err.message || "Could not send sign-in link." }, err.statusCode);
    }
    console.error("[sign-in] magic link request failed:", err);
    return json({ error: "Could not send sign-in link." }, 500);
  }

  return json({ ok: true });
}
