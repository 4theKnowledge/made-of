import { NextResponse } from "next/server";
import { DifficultyNotReady, type FailedDay } from "@/combine/daily-schedule-db";
import { UnreachableManifest, UnreachablePin } from "@/combine/manifest-solver";

/** Map the schedule layer's known errors to admin API responses.
 *  Returns null for anything unexpected (caller 500s). */
export function scheduleErrorResponse(err: unknown): NextResponse | null {
  if (err instanceof DifficultyNotReady) {
    return NextResponse.json(
      {
        error: "difficulty_computing",
        message:
          err.status.state === "computing"
            ? `Measuring item difficulty for this theme for the first time: ${err.status.done}/${err.status.total} items. Daily builds are paused until it finishes; try again then.`
            : "Measuring item difficulty for this theme for the first time. Daily builds are paused until it finishes; try again then.",
        status: err.status,
      },
      { status: 202 },
    );
  }
  if (err instanceof UnreachablePin) {
    return NextResponse.json(
      { error: "unreachable_pin", pin: err.pin, message: err.message },
      { status: 400 },
    );
  }
  if (err instanceof UnreachableManifest) {
    return NextResponse.json(
      {
        error: "unreachable_manifest",
        manifest: err.manifest,
        breakers: err.breakers ?? null,
        message: err.message,
      },
      { status: 400 },
    );
  }
  return null;
}

/** Wire shape for days the solver couldn't fill. */
export function failedDaysJson(failed: FailedDay[]) {
  return failed.map((f) => ({ day: f.day, reason: f.reason, items: f.items }));
}
