/**
 * GET /api/account/combine (T-0560): the Run history page as data, for the
 * app. Framework free (Request in, Response out; the session from the
 * request's own headers), so Next and apps/server serve the same handler.
 * The web page renders the same loader (src/lib/stats/account-views.ts).
 * Finished runs only: no run state, seeds or RNG (D14).
 */

import { json } from "@/api/respond";
import { sessionUserId } from "@/lib/request-session";
import { loadRunHistoryView } from "@/lib/stats/account-views";

export async function GET(req: Request): Promise<Response> {
  const userId = await sessionUserId(req.headers);
  if (!userId) return json({ error: "unauthorized" }, 401);
  return json(await loadRunHistoryView(userId), 200, { "cache-control": "private, no-store" });
}
