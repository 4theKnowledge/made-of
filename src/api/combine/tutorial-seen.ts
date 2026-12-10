import { requestSession } from "@/api/combine/request";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";

// Flip `hasSeenCombineTutorial = true` for the signed-in user so the
// Combine landing stops nudging them toward the tutorial on future visits.
// Anon players use a localStorage fallback (`madeof:cbtut`) — they never
// hit this endpoint.
// GET (T-0557): the flag itself, so the native app's nudge can follow the
// account like the web's (which reads it in the page's server render).
export async function GET(req: Request) {
  const session = await requestSession(req);
  if (!session) return new Response("Unauthorized", { status: 401 });
  const [row] = await getDb()
    .select({ seen: schema.authUser.hasSeenCombineTutorial })
    .from(schema.authUser)
    .where(eq(schema.authUser.id, session.user.id))
    .limit(1);
  return Response.json({ seen: row?.seen === true });
}

export async function POST(req: Request) {
  const session = await requestSession(req);
  if (!session) return new Response("Unauthorized", { status: 401 });
  const db = getDb();
  await db
    .update(schema.authUser)
    .set({ hasSeenCombineTutorial: true })
    .where(eq(schema.authUser.id, session.user.id));
  return Response.json({ ok: true });
}
