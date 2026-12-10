import { NextResponse, type NextRequest } from "next/server";
import { requireAdminApi } from "@/lib/admin";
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

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ day: string }> };

async function guard(ctx: Ctx): Promise<NextResponse | string> {
  const denied = await requireAdminApi();
  if (denied) return denied;
  const { day } = await ctx.params;
  if (!isDayKey(day)) return NextResponse.json({ error: "bad_day" }, { status: 400 });
  // Open days are fixed: players may be mid-run (T-0480).
  if (!isEditableDay(day)) return NextResponse.json({ error: "locked" }, { status: 409 });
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
export async function PUT(req: NextRequest, ctx: Ctx) {
  const day = await guard(ctx);
  if (typeof day !== "string") return day;
  const body = (await req.json().catch(() => null)) as {
    start?: string;
    goal?: string;
    reroll?: number;
    pin?: boolean;
  } | null;
  if (!body) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const live = await getLiveSnapshot();

  let pair: { startId: string; goalId: string; par: number };
  if (typeof body.start === "string" && typeof body.goal === "string") {
    const r = checkPair(live.snapshot, live.closed, body.start, body.goal);
    if (!r.ok) return NextResponse.json({ error: r.error, par: r.par }, { status: 422 });
    pair = r;
  } else if (typeof body.reroll === "number" && Number.isInteger(body.reroll) && body.reroll > 0) {
    pair = rerollPair(live, day, body.reroll);
  } else if (body.pin === true) {
    pair = (await linkSchedule(live, day, 1))[0];
  } else {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const ok = await pinDay(day, { startId: pair.startId, goalId: pair.goalId, par: pair.par });
  if (!ok) return NextResponse.json({ error: "pair_used" }, { status: 409 });
  return NextResponse.json({ row: await rowFor(day) });
}

/** DELETE /api/admin/link/daily/:day: back to the generator's pick. */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const day = await guard(ctx);
  if (typeof day !== "string") return day;
  await clearDay(day);
  return NextResponse.json({ row: await rowFor(day) });
}
