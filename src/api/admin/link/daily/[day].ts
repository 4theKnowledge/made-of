import { requireAdminFor } from "@/lib/admin-guard";
import { isDayKey } from "@made-of/core/combine/daily-window";
import { getLiveSnapshot } from "@/graph/live";
import {
  checkPair,
  clearDay,
  isEditableDay,
  linkSchedule,
  pinDay,
  rerollPair,
} from "@/graph/link-schedule";

type Ctx = { params: Promise<{ day: string }> };

async function guard(req: Request, ctx: Ctx): Promise<Response | string> {
  const denied = await requireAdminFor(req);
  if (denied) return denied;
  const { day } = await ctx.params;
  if (!isDayKey(day)) return Response.json({ error: "bad_day" }, { status: 400 });
  // Open days are fixed: players may be mid-run (T-0480).
  if (!isEditableDay(day)) return Response.json({ error: "locked" }, { status: 409 });
  return day;
}

async function rowFor(day: string) {
  const live = await getLiveSnapshot();
  return (await linkSchedule(live, day, 1))[0];
}

/**
 * PUT /api/admin/link/daily/:day
 *   { start, goal }  set a pair by slug (or id), checked for reach and par
 *   { reroll: n }    store the generator's nth alternative pair
 *   { pin: true }    store the pair the generator picks today
 * Returns the day's schedule row.
 */
export async function PUT(req: Request, ctx: Ctx) {
  const day = await guard(req, ctx);
  if (typeof day !== "string") return day;
  const body = (await req.json().catch(() => null)) as {
    start?: string;
    goal?: string;
    reroll?: number;
    pin?: boolean;
  } | null;
  if (!body) return Response.json({ error: "bad_request" }, { status: 400 });
  const live = await getLiveSnapshot();

  let pair: { startId: string; goalId: string; par: number };
  if (typeof body.start === "string" && typeof body.goal === "string") {
    const r = checkPair(live.snapshot, live.closed, body.start, body.goal);
    if (!r.ok) return Response.json({ error: r.error, par: r.par }, { status: 422 });
    pair = r;
  } else if (typeof body.reroll === "number" && Number.isInteger(body.reroll) && body.reroll > 0) {
    pair = rerollPair(live, day, body.reroll);
  } else if (body.pin === true) {
    pair = (await linkSchedule(live, day, 1))[0];
  } else {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  const ok = await pinDay(day, { startId: pair.startId, goalId: pair.goalId, par: pair.par });
  if (!ok) return Response.json({ error: "pair_used" }, { status: 409 });
  return Response.json({ row: await rowFor(day) });
}

/** DELETE /api/admin/link/daily/:day: back to the generator's pick. */
export async function DELETE(req: Request, ctx: Ctx) {
  const day = await guard(req, ctx);
  if (typeof day !== "string") return day;
  await clearDay(day);
  return Response.json({ row: await rowFor(day) });
}
