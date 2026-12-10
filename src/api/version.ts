/**
 * GET /api/version: the build's commit. Framework free, so Next and
 * apps/server serve the same handler (T-0567).
 */

import { json } from "./respond";

const VERSION =
  process.env.RAILWAY_GIT_COMMIT_SHA ||
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.GIT_COMMIT_SHA ||
  "dev";

export async function GET(): Promise<Response> {
  return json({ version: VERSION });
}
