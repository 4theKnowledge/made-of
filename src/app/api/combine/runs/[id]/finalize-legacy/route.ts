import { NextResponse, type NextRequest } from "next/server";
import { getRunOwner } from "@/lib/anon-session";
import { getSession } from "@/lib/session";
import { limiters, visitorKey, withRateLimit } from "@/api/rate-limit";
import { getRunForOwner, invalidateRun } from "@/combine/run-store";
import { finalizeFromStoredState } from "@/combine/progress-writer";
import { ENGINE_VERSION, type GameState } from "@/combine/engine";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface FinalizeBody {
  /** The client's local GameState. Older clients send it; it is ignored
   *  (T-0517). The server banks its own last replayed checkpoint. */
  state?: unknown;
  /** Elapsed wall-clock for the run. Same semantics as `/finish`. */
  durationMs?: unknown;
}

/**
 * Finalize a run whose stored engine version no longer matches the
 * current ENGINE_VERSION. Writes a `progress` row from the run's last
 * server-replayed checkpoint, stamped with the stored (old) version so
 * leaderboards can segment by engine, then invalidates the run.
 *
 * The client's claimed state is never trusted (T-0517): it can't be
 * replayed under the new reducer, so anything it says beyond the last
 * checkpoint is unverifiable. This is the same rescue `/finish` does for
 * a stale run (T-0315), so the two paths bank identical rows. Play since
 * the last checkpoint is lost; checkpoints are frequent enough that this
 * is a few moves at most.
 *
 * This route is deliberately narrow: it only accepts stale-engine
 * runs. A current-engine run must go through `/finish` (replayed).
 *
 * Only signed-in users get a progress row — anon runs just end.
 *
 * See T-0313 for the UX rationale ("auto-finalize mid-run on engine
 * bump") and why we chose this over versioned reducers.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const owner = await getRunOwner({ mint: false });
  if (!owner) {
    return NextResponse.json({ error: "no identity" }, { status: 401 });
  }
  const { id } = await params;
  const limited = await withRateLimit(
    req,
    limiters.combineRun,
    `${id}:${visitorKey(req)}`,
    () => null,
  );
  if (limited instanceof Response) return limited;

  let body: FinalizeBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  let clientDurationMs: number | null = null;
  if (body.durationMs != null) {
    const n = Number(body.durationMs);
    if (Number.isFinite(n) && n >= 0 && n <= 24 * 60 * 60 * 1000) {
      clientDurationMs = Math.floor(n);
    }
  }

  const run = await getRunForOwner(id, owner);
  if (!run) {
    return NextResponse.json({ error: "run not found" }, { status: 404 });
  }
  // Route is for stale engines only — a current-engine run has to go
  // through the real replay path.
  if (run.engineVersion === ENGINE_VERSION) {
    return NextResponse.json(
      { error: "run engine is current; use /finish" },
      { status: 400 },
    );
  }
  if (run.status !== "active") {
    return NextResponse.json({ alreadyEnded: true });
  }

  const session = await getSession();
  const stored = run.stateJson as unknown as GameState;
  const { progressWritten } = await finalizeFromStoredState(
    run,
    stored,
    session?.user?.id ?? null,
    { engineVersion: run.engineVersion, legacy: true, clientDurationMs },
  );
  // finalizeFromStoredState ends the run; mark it invalidated instead
  // (distinct from `ended` — this run didn't reach a natural conclusion
  // under the current reducer).
  await invalidateRun(run.id);

  return NextResponse.json({
    finalized: true,
    progressWritten,
    engineVersion: run.engineVersion,
  });
}
