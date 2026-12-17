/**
 * Forge progress on the account (T-0828): GET the signed-in player's best
 * stars per level, POST wins. Framework free, so Next and apps/server serve
 * the same handler.
 *
 * Each win that beats the stored best is a `progress` row (kind `forge`,
 * ref the level id, result `{ stars }`), so account delete and merge treat
 * it like Link and Combine results. Only stars are kept. There are no
 * scores to rank, so wins are taken as the app reports them.
 */

import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { MATCH_LEVELS } from "@made-of/core/match/levels";
import { getDb, schema } from "@/db/client";
import { sessionUserId } from "@/lib/request-session";
import { json } from "../respond";

const LEVELS = new Set(MATCH_LEVELS.map((l) => l.id));
const MAX_WINS = 50;

/** The player's best stars per level, by level id. */
async function bestOf(userId: string): Promise<Map<string, number>> {
  const rows = await getDb()
    .select({
      level: schema.progress.ref,
      stars: sql<number>`max(coalesce((${schema.progress.result}->>'stars')::int, 0))`,
    })
    .from(schema.progress)
    .where(and(eq(schema.progress.userId, userId), eq(schema.progress.kind, "forge")))
    .groupBy(schema.progress.ref);
  return new Map(rows.map((r) => [r.level, Number(r.stars)]));
}

export async function GET(req: Request): Promise<Response> {
  const userId = await sessionUserId(req.headers);
  if (!userId) return json({ error: "unauthorized" }, 401);
  const best = await bestOf(userId);
  return json({ levels: [...best].map(([level, stars]) => ({ level, stars })) });
}

export async function POST(req: Request): Promise<Response> {
  const userId = await sessionUserId(req.headers);
  if (!userId) return json({ error: "unauthorized" }, 401);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const wins = (body as { wins?: unknown })?.wins;
  if (!Array.isArray(wins) || wins.length < 1 || wins.length > MAX_WINS) return json({ error: "invalid_wins" }, 400);
  const asked = new Map<string, number>();
  for (const w of wins as { level?: unknown; stars?: unknown }[]) {
    const level = typeof w?.level === "string" ? w.level : "";
    const stars = w?.stars;
    if (!LEVELS.has(level) || typeof stars !== "number" || !Number.isInteger(stars) || stars < 1 || stars > 3) {
      return json({ error: "invalid_win" }, 400);
    }
    asked.set(level, Math.max(asked.get(level) ?? 0, stars));
  }
  const best = await bestOf(userId);
  // Only a better result is a new row, so a player has at most three a level.
  const rows = [...asked].filter(([level, stars]) => stars > (best.get(level) ?? 0));
  if (rows.length) {
    await getDb()
      .insert(schema.progress)
      .values(rows.map(([level, stars]) => ({ id: randomUUID(), userId, kind: "forge", ref: level, result: { stars } })));
    for (const [level, stars] of rows) best.set(level, stars);
  }
  return json({ levels: [...best].map(([level, stars]) => ({ level, stars })) });
}
