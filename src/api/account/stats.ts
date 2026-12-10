/**
 * GET /api/account/stats: the signed-in player's stats. Framework free, so
 * Next and apps/server serve the same handler (T-0567).
 */

import { json, text } from "@/api/respond";
import { sessionUserId } from "@/lib/request-session";
import { loadAccountStats } from "@/lib/stats/load";

export async function GET(req: Request): Promise<Response> {
  const userId = await sessionUserId(req.headers);
  if (!userId) return text("Unauthorized", 401);
  return json(await loadAccountStats(userId));
}
