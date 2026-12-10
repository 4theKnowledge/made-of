/**
 * GET /api/version: the build's commit, plus the app's version gate
 * (T-0578): the Combine `engineVersion` and the `minAppVersion` native
 * builds need. Framework free, so Next and apps/server serve the same
 * handler (T-0567). Never cached: an engine bump must reach the app on its
 * next launch or resume.
 */

import { ENGINE_REVISION, ENGINE_VERSION } from "@/combine/engine";
import { MIN_APP_VERSION } from "@/lib/app-version";
import { json } from "./respond";

const VERSION =
  process.env.RAILWAY_GIT_COMMIT_SHA ||
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.GIT_COMMIT_SHA ||
  "dev";

export async function GET(): Promise<Response> {
  return json(
    { version: VERSION, engineVersion: ENGINE_VERSION, engineRevision: ENGINE_REVISION, minAppVersion: MIN_APP_VERSION },
    200,
    { "cache-control": "no-store" },
  );
}
